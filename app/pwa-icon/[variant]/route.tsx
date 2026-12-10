import { ImageResponse } from "next/og";

const variants = {
  "192": { size: 192, radius: 40, padding: 0, mono: false },
  "512": { size: 512, radius: 108, padding: 0, mono: false },
  apple: { size: 180, radius: 0, padding: 0, mono: false },
  maskable: { size: 512, radius: 0, padding: 96, mono: false },
  badge: { size: 96, radius: 0, padding: 0, mono: true },
} as const;

const crossPath =
  "M4 9a2 2 0 0 0-2 2v2a2 2 0 0 0 2 2h4a1 1 0 0 1 1 1v4a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2v-4a1 1 0 0 1 1-1h4a2 2 0 0 0 2-2v-2a2 2 0 0 0-2-2h-4a1 1 0 0 1-1-1V4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4a1 1 0 0 1-1 1z";

export async function GET(_request: Request, { params }: { params: Promise<{ variant: string }> }) {
  const { variant } = await params;
  const config = variants[variant as keyof typeof variants];
  if (!config) return new Response("Not found", { status: 404 });
  const inner = config.size - config.padding * 2;
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: config.mono ? "transparent" : "#17191D",
          borderRadius: config.radius,
        }}
      >
        <svg
          width={Math.round(inner * 0.72)}
          height={Math.round(inner * 0.72)}
          viewBox="0 0 24 24"
          fill="none"
          stroke={config.mono ? "#FFFFFF" : "#FF9800"}
          strokeWidth={2.8}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d={crossPath} />
        </svg>
      </div>
    ),
    {
      width: config.size,
      height: config.size,
      headers: { "Cache-Control": "public, max-age=86400, immutable" },
    },
  );
}
