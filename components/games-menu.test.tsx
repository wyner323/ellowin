import { describe, expect, it } from "vitest"
import { GamesMenu } from "@/components/games-menu"
import { htmlToText, renderHtml } from "@/lib/test-render"

/** Painel de jogos do cabeçalho: só jogos com anúncio, links reais, abre por hover e foco (CSS) e some sem jogos. */
describe("GamesMenu", () => {
  const props = { href: "/catalogo/contas", label: "Contas de jogos", className: "item" }

  it("lista os jogos com link para a página de cada um e o atalho para todos", async () => {
    const html = await renderHtml(
      <GamesMenu {...props} games={[{ slug: "valorant", name: "Valorant" }, { slug: "free-fire", name: "Free Fire" }]} />,
    )
    const text = htmlToText(html)
    expect(text).toContain("Contas de jogos")
    expect(text).toContain("Jogos com anúncios")
    expect(html).toContain('href="/jogos/valorant"')
    expect(html).toContain('href="/jogos/free-fire"')
    expect(html).toContain('href="/jogos"')
    // o próprio item continua sendo o link da categoria
    expect(html).toContain('href="/catalogo/contas"')
    // abre por hover e por foco do teclado, sem JavaScript
    expect(html).toContain("group-hover:visible")
    expect(html).toContain("group-focus-within:visible")
  })

  it("sem nenhum jogo com anúncio vira só o link da categoria, sem painel", async () => {
    const html = await renderHtml(<GamesMenu {...props} games={[]} />)
    expect(html).toContain('href="/catalogo/contas"')
    expect(html).not.toContain("Jogos com anúncios")
    expect(html).not.toContain("group-hover")
  })

  it("o nome do jogo é escapado (nada vira HTML)", async () => {
    const html = await renderHtml(<GamesMenu {...props} games={[{ slug: "x", name: "<img src=x onerror=alert(1)>" }]} />)
    expect(html).not.toContain("<img src=x")
    expect(html).toContain("&lt;img src=x")
  })
})
