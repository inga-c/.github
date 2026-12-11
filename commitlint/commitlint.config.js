// Configuração base de commits da IngaCode: Conventional Commits 1.0.0
// (https://www.conventionalcommits.org/en/v1.0.0/#specification), com as regras do
// @commitlint/config-conventional. Única mudança: o tamanho das linhas do rodapé só
// avisa, porque o squash do GitHub gera o trailer Co-authored-by com o e-mail noreply
// do bot, que passa de 100 caracteres e não pode ser editado por quem faz o merge.
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'footer-max-line-length': [1, 'always', 100],
  },
}
