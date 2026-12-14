import prisma from "../db.server";

export async function loader() {
  const start = Date.now();
  let dbStatus: "ok" | "error" = "ok";

  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    dbStatus = "error";
  }

  const latencyMs = Date.now() - start;
  const healthy = dbStatus === "ok";

  return Response.json(
    {
      status: healthy ? "ok" : "unhealthy",
      timestamp: new Date().toISOString(),
      checks: { database: dbStatus },
      latencyMs,
    },
    { status: healthy ? 200 : 503 },
  );
}
