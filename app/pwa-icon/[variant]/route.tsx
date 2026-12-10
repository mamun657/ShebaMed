import { ImageResponse } from "next/og";

const variants = {
  "192": { size: 192, radius: 40, padding: 0, mono: false },
  "512": { size: 512, radius: 108, padding: 0, mono: false },
  apple: { size: 180, radius: 0, padding: 0, mono: false },
  maskable: { size: 512, radius: 0, padding: 96, mono: false },
  badge: { size: 96, radius: 0, padding: 0, mono: true },
} as const;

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
        <div
          style={{
            width: inner,
            height: inner,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: config.mono ? "#FFFFFF" : "#FF9800",
            fontSize: Math.round(inner * 0.72),
            fontWeight: 800,
            lineHeight: 1,
          }}
        >
          +
        </div>
      </div>
    ),
    {
      width: config.size,
      height: config.size,
      headers: { "Cache-Control": "public, max-age=86400, immutable" },
    },
  );
}
