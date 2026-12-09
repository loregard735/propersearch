# Texto da página na addons.mozilla.org

Copie e cole nos campos do formulário de envio.

## Nome
ProperSearch – filtro de resultados

## Resumo (máx. 250 caracteres)
Oculta anúncios que não contêm TODAS as palavras que você exige e completa a lista com as próximas páginas. Funciona no Mercado Livre, na Amazon, no AliExpress e em qualquer site que você ensinar com o seletor de elementos.

## Descrição
Cansado de buscar "elegoo centauri carbon 2 combo" e receber filamento, "centauri 2" e acessórios patrocinados antes do produto certo?

O ProperSearch filtra a lista de resultados que já está na tela:

• Abra com o ícone ou com Ctrl+Shift+U e digite as palavras que o anúncio DEVE conter (o termo da busca já vem preenchido).
• Anúncios sem todas as palavras são ocultados. Maiúsculas e acentos são ignorados.
• A lista é completada automaticamente com resultados das páginas seguintes, e mais páginas são carregadas quando você rola até o fim.
• Sintaxe: "frase exata", -excluir, a|b (uma ou outra). Números exigem correspondência exata: 2 não casa com 20 ou 2024.

Sites prontos: Mercado Livre, Amazon (todos os países) e AliExpress.

Qualquer outro site: use "Ensinar este site", clique num anúncio (e, se quiser, no título e no botão "próxima página"). O ProperSearch aprende o que deve filtrar naquele domínio.

Privacidade: só roda na aba em que você ativa a extensão. O acesso aos sites suportados serve só para manter o filtro ativo quando você troca de página. Não coleta nem envia dados. As páginas extras são carregadas do próprio site, e as configurações ficam salvas localmente.

Código aberto: https://github.com/loregard735/propersearch

## Categorias
- Compras (Shopping)
- Pesquisa (Search Tools)

## Tags
compras, busca, filtro, mercado livre, amazon, aliexpress

## Páginas de suporte
- Site: https://github.com/loregard735/propersearch
- Suporte: https://github.com/loregard735/propersearch/issues

## Licença
MIT

## Política de privacidade
Não é necessária (não coleta dados). Se o formulário pedir, use:
"O ProperSearch não coleta, armazena remotamente nem transmite dados pessoais. As configurações (seletores aprendidos e preferências) ficam salvas apenas no seu navegador, via storage.local."

## Notas para o revisor (em inglês)
ProperSearch hides search-result cards that don't contain all user-supplied keywords and appends results from the following pages.
- Injected on demand only (activeTab + tabs.executeScript) when the user clicks the toolbar button or presses the shortcut. No content scripts are registered.
- Host permissions for the built-in sites (and optional per-site permission for sites the user teaches) are used only to re-inject the script into the same tab after the user changes page while the filter is active, and to read results from a background tab that the extension opens and closes itself.
- Next pages are fetched from the same origin as the current tab (fetch + DOMParser) or, for JS-rendered sites such as AliExpress, loaded in an invisible same-origin iframe. Result nodes are imported with <script>/<iframe>/<noscript> removed. No remote code is executed.
- No data collection and no external servers. storage.local holds per-domain CSS selectors and UI preferences.
- The source is not minified or bundled. Test steps: open https://www.amazon.com/s?k=elegoo+centauri+carbon+2+combo, click the toolbar button, press Enter.
