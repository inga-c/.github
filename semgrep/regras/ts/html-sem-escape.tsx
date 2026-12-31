export function Descricao({ html, texto }: { html: string; texto: string }) {
  // ruleid: html-sem-escape
  const direto = <div className="descricao" dangerouslySetInnerHTML={{ __html: html }} />;

  // ruleid: html-sem-escape
  const comFilhos = <p dangerouslySetInnerHTML={{ __html: html }}></p>;

  // ruleid: html-sem-escape
  const props = { dangerouslySetInnerHTML: { __html: html } };

  // ok: html-sem-escape
  const seguro = <div className="descricao">{texto}</div>;

  return [direto, comFilhos, <div {...props} />, seguro];
}
