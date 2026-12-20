import { Figtree } from "next/font/google";
import "./globals.css";

const figtree = Figtree({subsets: ["latin"], display: "swap", variable: "--font"});

export const metadata = {
  title: "Savion Reporting Portal",
  appleWebApp: { capable: true, title: "Savion", statusBarStyle: "default" },
};
export const viewport = { themeColor: "#023f46" };

export default function RootLayout({children}) {
  return <html lang="en" className={figtree.variable}><body>{children}</body></html>;
}
