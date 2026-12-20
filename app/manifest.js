export default function manifest() {
  return {
    id: "/",
    name: "Savion Reporting Portal",
    short_name: "Savion",
    description: "Daily reports, expenses and leave for Savion field staff.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#023f46",
    lang: "en-IN",
    icons: [
      {src: "/icon-192.png", sizes: "192x192", type: "image/png"},
      {src: "/icon-512.png", sizes: "512x512", type: "image/png"},
      {src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable"},
    ],
  };
}
