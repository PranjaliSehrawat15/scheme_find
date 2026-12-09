import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function TestAgentsPage() {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }

  const { default: TestAgentsClient } = await import(
    "@/components/dev/test-agents-client"
  );
  return <TestAgentsClient />;
}
