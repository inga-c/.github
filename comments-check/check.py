#!/usr/bin/env python3
"""Check de comentários e supressões sobre as linhas que um PR acrescenta.

Falha (erro) quando uma linha nova traz:
  - TODO, FIXME, HACK ou XXX num comentário sem issue citada na mesma linha;
  - supressão de lint ou de tipo sem motivo e sem issue.
Avisa (não falha) quando um comentário novo só cita issue, RN ou fatia, sem o porquê.

Só lê o diff entre --base e --head e os arquivos do --head; sem dependências além
do Python 3. Uso: python3 check.py --base <sha> --head <sha> [--exclude <glob>...]
"""
import argparse
import fnmatch
import re
import subprocess
import sys

SOURCE_EXTENSIONS = (".dart", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".cs")

DEFAULT_EXCLUDES = (
    "*.g.dart",
    "*.freezed.dart",
    "*.gr.dart",
    "*.mocks.dart",
    "*.config.dart",
    "*/l10n/gen/*",
    "l10n/gen/*",
    "integration_test/generated/*",
    "*/generated/*",
    "*.generated.*",
    "*.d.ts",
    "*.Designer.cs",
    "*/Migrations/*.Designer.cs",
    "*/obj/*",
    "*/bin/*",
    "node_modules/*",
    "*/node_modules/*",
    "dist/*",
    "build/*",
)

# Issue citada: #123, owner/repo#123, link de issue ou PR do GitHub.
ISSUE_REF = re.compile(r"(?:[\w.-]+/[\w.-]+)?#\d+\b|https://github\.com/[\w.-]+/[\w.-]+/(?:issues|pull)/\d+")

COMMENT_START = re.compile(r"//|/\*|^\s*\*")
MARKER = re.compile(r"\b(TODO|FIXME|HACK|XXX)\b")

# Rastreabilidade que mora no commit, no PR e na spec.
TRACE_REF = re.compile(
    r"(?:[\w.-]+/[\w.-]+)?#\d+|\bRN[- ]?\d+\b|\b[Ff]atia\s*\d+\b|\bMOB-\d+\b|\bADR[- ]?\d+\b|\bF\d+\b",
)

FIX_HINT = "Abra uma issue e cite-a na linha, ou corrija a causa."


def run_git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def added_lines(base, head):
    """Devolve {arquivo: [números das linhas acrescentadas]} do diff base...head."""
    diff = run_git("diff", "--unified=0", "--no-color", "--no-ext-diff", "--diff-filter=AMR", f"{base}...{head}")
    result = {}
    current = None
    for line in diff.splitlines():
        if line.startswith("+++ "):
            path = line[4:]
            current = path[2:] if path.startswith("b/") else None
            if current is not None:
                result.setdefault(current, [])
        elif line.startswith("@@") and current is not None:
            match = re.match(r"@@ -\S+ \+(\d+)(?:,(\d+))? @@", line)
            start, count = int(match.group(1)), int(match.group(2) or "1")
            result[current].extend(range(start, start + count))
    return result


def file_lines(head, path):
    return run_git("show", f"{head}:{path}").splitlines()


def is_excluded(path, excludes):
    return any(fnmatch.fnmatch(path, pattern) or fnmatch.fnmatch("/" + path, "*/" + pattern) for pattern in excludes)


def comment_part(line):
    """Trecho da linha a partir do início do comentário, ou None se não houver comentário."""
    match = COMMENT_START.search(line)
    return line[match.start():] if match else None


def is_plain_comment(line):
    """Linha só de comentário que não é outra diretiva: vale como motivo da linha seguinte."""
    stripped = line.strip()
    if not (stripped.startswith("//") or stripped.startswith("/*") or stripped.startswith("*")):
        return False
    text = re.sub(r"^(//+|/\*+|\*+/?)\s*", "", stripped).rstrip("*/ ").strip()
    if not text or find_suppression(line) is not None:
        return False
    return len(re.findall(r"\w+", text)) >= 2


def find_suppression(line):
    """Devolve (nome da supressão, motivo na própria linha?) ou None."""
    dart = re.search(r"//\s*(ignore_for_file|ignore)\s*:\s*(.*)$", line)
    if dart:
        # O analyzer só aceita nomes de regra depois de "ignore:"; o motivo vai na linha de cima
        # (regra document_ignores do Dart) ou numa issue citada.
        return f"// {dart.group(1)}:", False

    ts = re.search(r"@ts-(ignore|nocheck|expect-error)\b(.*)$", line)
    if ts:
        kind, rest = ts.group(1), ts.group(2).strip(" :-*/")
        if kind == "expect-error":
            return "@ts-expect-error", bool(re.search(r"\w{3,}", rest))
        return f"@ts-{kind}", bool(re.search(r"\w{3,}", rest))

    eslint = re.search(r"eslint-disable(?:-next-line|-line)?\b(.*)$", line)
    if eslint:
        reason = eslint.group(1).split(" -- ", 1)
        return "eslint-disable", len(reason) == 2 and bool(re.search(r"\w{3,}", reason[1]))

    pragma = re.search(r"#pragma\s+warning\s+disable\b(.*)$", line)
    if pragma:
        trailing = pragma.group(1).split("//", 1)
        return "#pragma warning disable", len(trailing) == 2 and bool(re.search(r"\w{3,}", trailing[1]))

    suppress = re.search(r"\[(?:assembly:\s*)?SuppressMessage\b(.*)$", line)
    if suppress:
        justification = re.search(r'Justification\s*=\s*"([^"]*)"', suppress.group(1))
        return "[SuppressMessage]", bool(justification and re.search(r"\w{3,}", justification.group(1)))

    return None


def only_trace(comment):
    """Comentário que, tirando as referências, não explica nada."""
    if not TRACE_REF.search(comment):
        return False
    text = re.sub(r"^(//+|/\*+|\*+)\s*", "", comment.strip()).rstrip("*/ ")
    text = TRACE_REF.sub(" ", text)
    words = [w for w in re.findall(r"[^\W\d_]{2,}", text) if w.lower() not in {"ver", "see", "issue", "da", "do", "de", "e"}]
    return len(words) < 3


def is_comment_line(line):
    return line.strip().startswith(("//", "/*", "*"))


def comment_block(lines, number):
    """Primeira linha e texto do bloco de comentário (linhas seguidas só de comentário) que contém a linha."""
    if not is_comment_line(lines[number - 1]):
        return number, comment_part(lines[number - 1])
    start = end = number
    while start > 1 and is_comment_line(lines[start - 2]):
        start -= 1
    while end < len(lines) and is_comment_line(lines[end]):
        end += 1
    return start, " ".join(lines[start - 1:end])


def annotate(level, path, line, title, message):
    print(f"::{level} file={path},line={line},title={title}::{message}")


def check(base, head, excludes):
    errors = warnings = 0
    for path, numbers in sorted(added_lines(base, head).items()):
        if not path.endswith(SOURCE_EXTENSIONS) or is_excluded(path, excludes) or not numbers:
            continue
        lines = file_lines(head, path)
        warned_blocks = set()
        for number in numbers:
            if number > len(lines):
                continue
            line = lines[number - 1]
            has_issue = bool(ISSUE_REF.search(line))

            suppression = find_suppression(line)
            if suppression is not None:
                name, reason_inline = suppression
                previous = lines[number - 2] if number >= 2 else ""
                if not (has_issue or reason_inline or is_plain_comment(previous)):
                    errors += 1
                    annotate(
                        "error",
                        path,
                        number,
                        "Supressão sem motivo",
                        f"{name} sem motivo. Escreva o porquê num comentário na linha de cima "
                        f"(ou em ' -- motivo' no eslint-disable, ou em Justification no SuppressMessage) "
                        f"e cite a issue que vai tirar a supressão. {FIX_HINT}",
                    )
                continue

            comment = comment_part(line)
            if comment is None:
                continue
            marker = MARKER.search(comment)
            if marker and not has_issue:
                errors += 1
                annotate(
                    "error",
                    path,
                    number,
                    f"{marker.group(1)} sem issue",
                    f"{marker.group(1)} sem issue. Use {marker.group(1)}(#123): o que falta. {FIX_HINT}",
                )
                continue
            block_start, block_text = comment_block(lines, number)
            if not marker and block_start not in warned_blocks and only_trace(block_text):
                warned_blocks.add(block_start)
                warnings += 1
                annotate(
                    "warning",
                    path,
                    block_start,
                    "Comentário só com referência",
                    "Este comentário só cita issue, RN ou fatia. Isso vai no commit ou no PR; "
                    "no código, explique o porquê que o código não diz, ou tire o comentário.",
                )
    print(f"comments-check: {errors} erro(s), {warnings} aviso(s).")
    return 1 if errors else 0


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base", required=True)
    parser.add_argument("--head", required=True)
    parser.add_argument("--exclude", action="append", default=[], help="glob extra a ignorar (repetível)")
    args = parser.parse_args()
    excludes = DEFAULT_EXCLUDES + tuple(p.strip() for p in args.exclude if p.strip())
    sys.exit(check(args.base, args.head, excludes))


if __name__ == "__main__":
    main()
