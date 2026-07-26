import type { Metadata } from "next";
import { PresenceArtwork } from "./components/PresenceArtwork";

export const metadata: Metadata = {
  title: "MOMENT — 반응형 말씀 설치 프로토타입",
  description:
    "카메라로 사람의 머무름을 인식해 말씀을 천천히 전환하는 디지털 아트 프로토타입",
};

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ display?: string }>;
}) {
  const params = await searchParams;
  return <PresenceArtwork displayOnly={params.display === "1"} />;
}
