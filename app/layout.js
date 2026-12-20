import "./globals.css";

export const metadata = { title: "Savion Reporting Portal" };
export const viewport = { themeColor: "#18446b" };

export default function RootLayout({children}) {
  return <html lang="en"><body>{children}</body></html>;
}
