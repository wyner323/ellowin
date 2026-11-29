import { SiteHeader } from '@/components/site-header'
import { SiteFooter } from '@/components/site-footer'
import {
  CategoryGrid,
  FeaturedListings,
  GameStrip,
  GuaranteeStrip,
  Hero,
  HowItWorks,
  SellBand,
  TrustSection,
} from '@/components/home-sections'
import { serializeJsonLd } from '@/lib/product-jsonld'
import { websiteJsonLd } from '@/lib/seo'

export default function HomePage() {
  return (
    <div className="flex min-h-screen flex-col">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(websiteJsonLd()) }}
      />
      <SiteHeader />
      <main id="conteudo" className="flex-1">
        <Hero />
        <FeaturedListings />
        <GuaranteeStrip />
        <CategoryGrid />
        <GameStrip />
        <HowItWorks />
        <SellBand />
        <TrustSection />
      </main>
      <SiteFooter />
    </div>
  )
}
