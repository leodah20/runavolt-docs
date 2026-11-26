# Teste de recursos do site público

Este pacote de ferramentas é exclusivo do teste do site. Não altera as dependências da Central, não acessa dados ou serviços da instalação e não precisa de conta de usuário.

O workflow do Pages instala a versão fixada no lockfile, prepara Chromium e executa o teste antes de enviar o artefato para publicação. Qualquer falha impede o deploy. A validação de conteúdo sensível continua sendo obrigatória na etapa anterior.

O teste gera o site numa pasta temporária, abre somente esse conteúdo em loopback num subdiretório como o GitHub Pages, sem encaminhamento para a Central, e bloqueia conexões externas. A pasta temporária, o navegador e o servidor são fechados ao terminar.

São conferidas todas as 16 páginas em desktop e três páginas representativas em largura móvel. O teste exige o documento completo, a folha de estilo aplicada, o fundo escuro aprovado, fontes, imagens HTML e imagens de fundo decodificáveis e ausência de rolagem horizontal.

Sete falhas são simuladas só no navegador: CSS ausente, logo corrompido, imagem de fundo corrompida, fonte ausente, tema branco, fragmento sem layout e caminho absoluto incompatível com o subdiretório do Pages. Cada simulação precisa ser recusada para o teste passar.

## Executar na worktree

Na raiz da worktree, após instalar Node:

~~~text
npm ci --prefix tests/site-tools --ignore-scripts
node tests/site-tools/node_modules/playwright/cli.js install chromium
node --test tests/site.test.mjs tests/site-tools/site-browser.test.mjs
~~~

No Linux, a instalação do navegador pode exigir dependências do sistema; o workflow usa Ubuntu 24.04 e a opção oficial `--with-deps`. O sistema do teste também fica fixado para evitar que uma troca de `ubuntu-latest` quebre a compatibilidade. Para desenvolvimento, `SITE_TEST_BROWSER` pode apontar a um Chrome já instalado, sem alterar a configuração do usuário. O CI usa o Chromium correspondente à versão fixada.

Isso valida o pacote antes da publicação. Não garante a rede do visitante nem protege contra indisponibilidade futura do GitHub Pages. Não é comparação pixel a pixel de todo o design.
