#!/usr/bin/env python3
"""Testes do check de comentários: cada caso monta um repositório git com um commit
base e um commit de PR, roda o check e confere se falha, avisa ou passa.
Uso: python3 comments-check/test_check.py
"""
import os
import subprocess
import sys
import tempfile
import unittest

CHECK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "check.py")


def git(cwd, *args):
    subprocess.run(
        ["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null", *args],
        cwd=cwd,
        check=True,
        capture_output=True,
    )


def run_check(path, before, after, extra_args=()):
    """Commita `before` em `path`, depois `after`, e roda o check sobre o diff."""
    with tempfile.TemporaryDirectory() as repo:
        git(repo, "init", "-q", "-b", "main")
        full = os.path.join(repo, path)
        os.makedirs(os.path.dirname(full) or repo, exist_ok=True)
        with open(full, "w", encoding="utf-8") as handle:
            handle.write(before)
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "base")
        with open(full, "w", encoding="utf-8") as handle:
            handle.write(after)
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "pr")
        result = subprocess.run(
            [sys.executable, CHECK, "--base", "HEAD~1", "--head", "HEAD", *extra_args],
            cwd=repo,
            capture_output=True,
            text=True,
        )
        return result.returncode, result.stdout


BASE = "void main() {}\n"


class Dart(unittest.TestCase):
    def test_todo_sem_issue_falha(self):
        code, out = run_check("lib/a.dart", BASE, BASE + "// TODO: trocar pelo serviço novo\n")
        self.assertEqual(code, 1, out)
        self.assertIn("::error file=lib/a.dart,line=2,title=TODO sem issue", out)

    def test_todo_com_issue_passa(self):
        code, out = run_check("lib/a.dart", BASE, BASE + "// TODO(#123): trocar pelo serviço novo\n")
        self.assertEqual(code, 0, out)

    def test_ignore_sem_motivo_falha(self):
        code, out = run_check("lib/a.dart", BASE, BASE + "// ignore: unused_element\nint _x = 1;\n")
        self.assertEqual(code, 1, out)
        self.assertIn("title=Supressão sem motivo", out)

    def test_ignore_for_file_sem_motivo_falha(self):
        code, out = run_check("lib/a.dart", BASE, "// ignore_for_file: avoid_print\n" + BASE)
        self.assertEqual(code, 1, out)

    def test_ignore_com_motivo_na_linha_de_cima_passa(self):
        after = BASE + "// O plugin exige o campo, mesmo sem uso no app.\n// ignore: unused_element\nint _x = 1;\n"
        code, out = run_check("lib/a.dart", BASE, after)
        self.assertEqual(code, 0, out)

    def test_ignore_com_issue_passa(self):
        code, out = run_check("lib/a.dart", BASE, BASE + "// ignore: unused_element #321\nint _x = 1;\n")
        self.assertEqual(code, 0, out)

    def test_arquivo_gerado_nao_conta(self):
        code, out = run_check("lib/a.g.dart", BASE, BASE + "// ignore_for_file: type=lint\n// TODO: x\n")
        self.assertEqual(code, 0, out)

    def test_comentario_so_com_referencia_avisa_sem_falhar(self):
        code, out = run_check("lib/a.dart", BASE, BASE + "// RN-49 / Fatia 16 (#189)\n")
        self.assertEqual(code, 0, out)
        self.assertIn("::warning file=lib/a.dart,line=2,title=Comentário só com referência", out)

    def test_referencia_no_fim_de_comentario_de_varias_linhas_nao_avisa(self):
        after = BASE + "/// Registra o evento do funil quando o cliente\n/// conclui o Agendamento pela\n/// barbearia (#71).\n"
        code, out = run_check("lib/a.dart", BASE, after)
        self.assertEqual(code, 0, out)
        self.assertNotIn("::warning", out)

    def test_bloco_so_com_referencias_avisa_uma_vez(self):
        after = BASE + "// RN-49\n// Fatia 16 (#189)\n"
        code, out = run_check("lib/a.dart", BASE, after)
        self.assertEqual(code, 0, out)
        self.assertEqual(out.count("::warning"), 1, out)
        self.assertIn("line=2,", out)

    def test_comentario_com_porque_nao_avisa(self):
        after = BASE + "// O salão fecha o caixa no dia seguinte, por isso o retroativo (RN-49).\n"
        code, out = run_check("lib/a.dart", BASE, after)
        self.assertEqual(code, 0, out)
        self.assertNotIn("::warning", out)


class TypeScript(unittest.TestCase):
    def test_fixme_em_bloco_sem_issue_falha(self):
        code, out = run_check("src/a.ts", "", "/* FIXME: tratar o fuso */\nexport const a = 1;\n")
        self.assertEqual(code, 1, out)
        self.assertIn("title=FIXME sem issue", out)

    def test_hack_com_link_de_issue_passa(self):
        after = "// HACK https://github.com/inga-c/iagenda-link/issues/12: remover com o SDK novo\n"
        code, out = run_check("src/a.tsx", "", after)
        self.assertEqual(code, 0, out)

    def test_ts_ignore_sem_motivo_falha(self):
        code, out = run_check("src/a.ts", "", "// @ts-ignore\nconst a: number = 'x';\n")
        self.assertEqual(code, 1, out)
        self.assertIn("title=Supressão sem motivo", out)

    def test_ts_nocheck_sem_motivo_falha(self):
        code, out = run_check("src/a.ts", "", "// @ts-nocheck\nexport {};\n")
        self.assertEqual(code, 1, out)

    def test_ts_expect_error_com_descricao_passa(self):
        after = "// @ts-expect-error a lib não tipa o segundo argumento\nfoo(1, 2);\n"
        code, out = run_check("src/a.ts", "", after)
        self.assertEqual(code, 0, out)

    def test_ts_expect_error_sem_descricao_falha(self):
        code, out = run_check("src/a.ts", "", "// @ts-expect-error\nfoo(1, 2);\n")
        self.assertEqual(code, 1, out)

    def test_eslint_disable_sem_motivo_falha(self):
        code, out = run_check("src/a.tsx", "", "// eslint-disable-next-line react-hooks/exhaustive-deps\n")
        self.assertEqual(code, 1, out)

    def test_eslint_disable_com_motivo_passa(self):
        after = "// eslint-disable-next-line react-hooks/exhaustive-deps -- roda só na montagem, de propósito\n"
        code, out = run_check("src/a.tsx", "", after)
        self.assertEqual(code, 0, out)

    def test_todo_em_codigo_antigo_nao_conta(self):
        before = "// TODO: legado\nexport const a = 1;\n"
        code, out = run_check("src/a.ts", before, before + "export const b = 2;\n")
        self.assertEqual(code, 0, out)

    def test_palavra_todo_fora_de_comentario_nao_conta(self):
        code, out = run_check("src/a.ts", "", "export const TODO = 'lista';\n")
        self.assertEqual(code, 0, out)

    def test_exclude_extra(self):
        code, out = run_check("src/vendor/x.js", "", "// TODO: x\n", ["--exclude", "src/vendor/*"])
        self.assertEqual(code, 0, out)


class CSharp(unittest.TestCase):
    BASE = "namespace A;\n"

    def test_xxx_sem_issue_falha(self):
        code, out = run_check("src/A.cs", self.BASE, self.BASE + "// XXX: conferir o arredondamento\n")
        self.assertEqual(code, 1, out)
        self.assertIn("title=XXX sem issue", out)

    def test_todo_com_issue_passa(self):
        code, out = run_check("src/A.cs", self.BASE, self.BASE + "// TODO(#52): conferir o arredondamento\n")
        self.assertEqual(code, 0, out)

    def test_pragma_sem_motivo_falha(self):
        code, out = run_check("src/A.cs", self.BASE, self.BASE + "#pragma warning disable CS0618\n")
        self.assertEqual(code, 1, out)
        self.assertIn("title=Supressão sem motivo", out)

    def test_pragma_com_motivo_passa(self):
        after = self.BASE + "#pragma warning disable CS0618 // a API nova do provedor ainda não tem o campo\n"
        code, out = run_check("src/A.cs", self.BASE, after)
        self.assertEqual(code, 0, out)

    def test_suppress_message_sem_justificativa_falha(self):
        after = self.BASE + '[SuppressMessage("Style", "IDE0060")]\n'
        code, out = run_check("src/A.cs", self.BASE, after)
        self.assertEqual(code, 1, out)

    def test_suppress_message_com_justificativa_passa(self):
        after = self.BASE + '[SuppressMessage("Style", "IDE0060", Justification = "Assinatura exigida pelo n8n")]\n'
        code, out = run_check("src/A.cs", self.BASE, after)
        self.assertEqual(code, 0, out)

    def test_designer_gerado_nao_conta(self):
        after = self.BASE + "#pragma warning disable CS1591\n"
        code, out = run_check("src/Migrations/0001.Designer.cs", self.BASE, after)
        self.assertEqual(code, 0, out)


class Outros(unittest.TestCase):
    def test_arquivo_que_nao_e_codigo_nao_conta(self):
        code, out = run_check("docs/a.md", "", "TODO: escrever\n")
        self.assertEqual(code, 0, out)

    def test_diff_sem_problema_passa_com_resumo(self):
        code, out = run_check("src/a.ts", "", "export const a = 1;\n")
        self.assertEqual(code, 0, out)
        self.assertIn("comments-check: 0 erro(s), 0 aviso(s).", out)


if __name__ == "__main__":
    unittest.main(verbosity=2)
