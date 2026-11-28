# Runavolt Docs

![Arquitetura Runavolt: diagramas e exemplos didáticos. Banner orbital roxo sobre fundo grafite.](site-src/readme-banner.svg)

**[Abrir o mapa de arquitetura](https://leodah20.github.io/runavolt-blog-publico/) · [Ler os capítulos](https://leodah20.github.io/runavolt-blog-publico/estudos/) · [Ver a Central em ação](https://leodah20.github.io/runavolt-blog-publico/demonstracao/)**

Documentação pública da Central de Chamados da Runavolt. Os links acima abrem a versão atual do Blog. O mapa explica como registros, histórico e evidências ajudam a acompanhar um atendimento e preparar o relatório mensal. Os 13 capítulos detalham as decisões técnicas com diagramas e exemplos fictícios.

Quer ver a interface em vez dos diagramas? A demonstração no Blog mostra as telas reais da Central em um cenário inventado, com capturas e vídeos para PC e celular.

## O que fica privado

O código da aplicação é privado e não faz parte deste repositório. As referências a nomes de módulos e funções nos capítulos são explicações técnicas, não acesso à implementação. O site não consulta a Central nem recebe banco, anexos, mensagens, sessões, chaves ou logs. Exemplos de caminhos e dados são fictícios. Recursos descritos como locais podem não estar disponíveis em outras instalações.

Este repositório começou com um histórico novo. Não é um clone público do histórico da aplicação.

## Publicação e testes obrigatórios

O GitHub Pages só recebe o pacote depois de passar na validação de conteúdo e no teste com Chromium. Não use o HTML de `site-src/` diretamente: são fragmentos usados pelo gerador. A página completa fica em `site/` depois do build.

Na raiz deste repositório:

~~~text
node --test tests/site.test.mjs
node scripts/build-site.mjs
npm ci --prefix tests/site-tools --ignore-scripts
node tests/site-tools/node_modules/playwright/cli.js install chromium
node --test tests/site-tools/site-browser.test.mjs
~~~

O [guia dos testes de navegador](tests/site-tools/README.md) descreve as falhas simuladas. O teste de conteúdo identifica padrões conhecidos de possíveis segredos e endereços, sem imprimir os valores encontrados. Ele não substitui revisão humana nem reconhece texto em fotos ou todos os formatos de segredo.

Não adicione dados da operação. Atualizações da aplicação não devem ser copiadas para cá em bloco. Publique somente material didático revisado.

Licença Apache-2.0. Mermaid e fontes mantêm os avisos e as licenças dos seus fornecedores.
