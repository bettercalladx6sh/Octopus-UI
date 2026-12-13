import Navbar from "@/app/components/navbar/Navbar";
import AsciiOctopusHero from "@/app/components/ascii-octopus/AsciiOctopusHero";

export default function Home() {
  return (
    <>
      <Navbar />
      <AsciiOctopusHero />
      <div className="flex flex-col items-center justify-center min-h-screen bg-[#0D0D0D] w-full h-screen">
        <div className="flex flex-col items-center justify-start w-full max-w-[745px] px-4 text-black font-inter min-h-screen text-[15px] py-15 gap-10"></div>
      </div>
    </>
  );
}
