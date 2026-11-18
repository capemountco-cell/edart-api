import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Edart API" },
      { name: "description", content: "Backend API for the Edart macOS iPhone agent." },
      { property: "og:title", content: "Edart API" },
      { property: "og:description", content: "Backend API for the Edart macOS iPhone agent." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => <p className="p-4 font-mono">Edart API is running</p>,
});
