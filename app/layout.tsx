export const metadata = { title: "Survey Creator AI assistant PROTO" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, height: "100vh", display: "flex", flexDirection: "column", fontFamily: "Open Sans, Segoe UI, sans-serif" }}>
        {children}
      </body>
    </html>
  );
}
