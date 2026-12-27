import { qorunReminder } from "@/lib/qorun-reminder";

export const dynamic = "force-dynamic";
export async function GET() {
  return Response.json(await qorunReminder(), { headers: { "Cache-Control": "no-store" } });
}
