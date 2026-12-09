# ProperSearch (extensão para Firefox)

Oculta anúncios que **não contêm todas** as palavras-chave digitadas e completa a lista automaticamente com resultados das próximas páginas.

Exemplo: buscando `elegoo centauri carbon 2 combo`, somem "Elegoo Filament", "Centauri 2", "Centauri Carbon"… e ficam só os anúncios com as 5 palavras, juntando resultados das páginas 2, 3, … até preencher a lista.

## Instalar

**Temporário (qualquer Firefox, some ao fechar o navegador):**
1. Abra `about:debugging#/runtime/this-firefox`
2. Clique em **Carregar extensão temporária…** e escolha `extension/manifest.json` (ou `dist/propersearch.xpi`)

**Permanente:** o Firefox normal só instala extensões assinadas. Opções:
- Firefox **Developer Edition / Nightly / ESR**: em `about:config`, defina `xpinstall.signatures.required = false` e arraste `dist/propersearch.xpi` para o Firefox.
- Ou assine de graça (como extensão "não listada") em <https://addons.mozilla.org/developers/> enviando o `.xpi` (para um fork, troque o `id` em `manifest.json` → `browser_specific_settings.gecko.id`).

## Usar

1. Faça a busca no site e espere a lista carregar.
2. Clique no ícone da extensão ou tecle **Ctrl+Shift+U**. O campo já vem com o termo da busca.
3. Ajuste as palavras e tecle **Enter**. Anúncios sem todas as palavras somem e as próximas páginas são carregadas até completar a lista. Ao rolar até o fim, mais páginas são carregadas.
   Se o atalho não responder, outro programa pode estar usando a mesma combinação. Troque em `about:addons` → ⚙ → **Gerenciar atalhos de extensões**.
4. **Esc** fecha o painel. O filtro continua ativo e um botão flutuante mostra a contagem (o × desliga o filtro).

Sintaxe:

| Escreva | Significado |
|---|---|
| `centauri carbon 2` | precisa ter todas as palavras (ignora maiúsculas e acentos) |
| `"carbon 2"` | frase exata, nessa ordem |
| `-cabo` | NÃO pode ter a palavra |
| `nvme\|sata` | uma ou outra |

Números e palavras de 1–2 letras precisam aparecer como palavra inteira: `2` não casa com `20`, `2024` ou `1.2`, mas casa com `2kg` e `v2`.

## Sites

Já vêm configurados: **Mercado Livre**, **Amazon** (todos os domínios) e **AliExpress**.

**Qualquer outro site:** no painel, abra **Ensinar este site**:
1. **Selecionar anúncio**: passe o mouse sobre um anúncio. Os semelhantes ficam com contorno azul. Use **↑/↓** para aumentar ou diminuir a seleção e clique para confirmar.
2. **Título** (opcional): clique no título de um anúncio para filtrar só pelo título, e não pelo cartão inteiro (preço, frete etc.).
3. **Próxima página** (opcional): clique no link "próxima". Sem isso, a extensão procura `rel=next`, links "Próxima/Next/›" ou o parâmetro `page` da URL.

A configuração fica salva por domínio. Em **Seletores (avançado)** dá para editar os seletores CSS, o parâmetro de página e o modo de carregamento:
- `fetch`: baixa o HTML da próxima página (rápido, para sites com HTML estático: Mercado Livre e Amazon)
- `iframe`: abre a próxima página num iframe invisível e rola por ela (sites montados por JavaScript: AliExpress)
- `tab`: abre a próxima página numa aba em segundo plano, lê os anúncios e fecha a aba (sites que bloqueiam `fetch`/iframe, como o Mercado Livre pedindo verificação)
- `auto`: tenta `fetch`, depois `iframe`, depois `tab`; lembra o método que funcionou no site

Também dá para ensinar um site que já vem configurado: a configuração aprendida tem prioridade.

## Privacidade

Permissões: `activeTab` e `storage`, mais acesso aos sites embutidos (Mercado Livre, Amazon, AliExpress) para reaplicar o filtro quando você troca de página. Nos sites ensinados por você, o Firefox pede essa permissão uma vez (opcional). O script só entra numa aba depois que você clica no ícone ou usa o atalho. Nada é enviado a terceiros, e as páginas extras são carregadas do próprio site.

## Desenvolvimento

```
extension/      código da extensão (manifest v2)
  matcher.js    lógica das palavras-chave
  content.js    painel, filtro, paginação, seletor de elementos
  background.js ícone, atalho e badge
test/           testes do matcher:  node test/matcher.test.mjs
build.ps1       gera dist/propersearch.xpi
```
