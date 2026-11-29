import { withSentryConfig } from "@sentry/nextjs/config"

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Não anuncia o framework/versão em cada resposta (x-powered-by: Next.js).
  poweredByHeader: false,
  // O código-fonte original NÃO vai para o navegador: sem mapas de código em produção (cada .map entregaria o fonte legível).
  // Fica explícito para que ninguém ligue por engano; `lib/security-guard.test.ts` confere que continua falso.
  productionBrowserSourceMaps: false,
  experimental: {
    serverActions: {
      // Só a própria origem chama uma server action (nenhum host extra) e o corpo tem teto de 1 MB: o parser não consome memória à toa.
      allowedOrigins: [],
      bodySizeLimit: "1mb",
    },
  },
  images: {
    // Otimização ligada: o Next serve AVIF/WebP no tamanho certo para cada tela,
    // reduzindo o peso das fotos dos anúncios sem esforço do vendedor.
    formats: ["image/avif", "image/webp"],
    remotePatterns: [
      {
        protocol: "https",
        // ELLOWIN_BLOB_HOST (host exato da loja de Blob do app) fecha o curinga: sem ela, o otimizador de imagens
        // serviria e recodificaria imagens de QUALQUER loja de Blob.
        hostname: process.env.ELLOWIN_BLOB_HOST?.trim() || "*.public.blob.vercel-storage.com",
      },
    ],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), browsing-topics=(), interest-cohort=()",
          },
          // Isola a janela do site de outras origens (ataques de janela cruzada) e proíbe políticas legadas do Flash/PDF.
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
        ],
      },
    ]
  },
}

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  silent: true,
  // Upload de source map exige um token de organização (SENTRY_AUTH_TOKEN).
  // Sem ele o build continua normal — só os stack traces no Sentry ficam
  // minificados até a variável existir na Vercel.
  // Com o token, o mapa sobe para o Sentry e é APAGADO do que vai ao ar (nunca fica servido ao público).
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN, deleteSourcemapsAfterUpload: true },
  disableLogger: true,
  automaticVercelMonitors: false,
})
