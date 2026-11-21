// Match the dark theme in Atlas Desktop's src/style.css. The extension also
// needs these roles before pairing, including in isolated content shadow roots.
const atlasDarkTheme = `
  color-scheme: dark;
  --background: #000714;
  --foreground: #d0d7e5;
  --card: #001233;
  --card-foreground: #d0d7e5;
  --popover: #001233;
  --popover-foreground: #d0d7e5;
  --primary: #4ba3fb;
  --primary-hover: #74bbff;
  --primary-foreground: #000714;
  --secondary: #022950;
  --secondary-hover: #0a477f;
  --secondary-foreground: #c3e0fe;
  --muted: #141a25;
  --muted-hover: #26364d;
  --muted-foreground: #9ba3b5;
  --accent: #f59e0b;
  --accent-foreground: #000714;
  --content-safe: #55c797;
  --content-safe-action: #147c53;
  --content-safe-action-hover: #116744;
  --content-sketchy-action: #a15c07;
  --content-sketchy-action-hover: #854c06;
  --content-warning: #f5b847;
  --content-unsafe: #ff3b30;
  --destructive: #991b1b;
  --destructive-hover: #dc2626;
  --destructive-foreground: #ffffff;
  --border: #33415c;
  --input: #4d628b;
  --ring: #0f85fa;
  --radius: 0.25rem;
`;

export const atlasDarkThemeCss = `:host { ${atlasDarkTheme} }`;

export function applyAtlasDarkTheme(documentContext = document) {
  const style = documentContext.createElement('style');
  style.textContent = `:root { ${atlasDarkTheme} }`;
  documentContext.documentElement.classList.add('dark');
  documentContext.head.append(style);
}
