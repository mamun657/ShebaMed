import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "ShebaMed",
    short_name: "ShebaMed",
    description: "Patient-controlled medical records and medication reminders.",
    start_url: "/patient/medications",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#FF9800",
    categories: ["health", "medical"],
    icons: [
      { src: "/pwa-icon/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/pwa-icon/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/pwa-icon/maskable", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Today’s medication schedule", url: "/patient/medications?tab=schedule", icons: [{ src: "/pwa-icon/192", sizes: "192x192" }] },
    ],
  };
}
