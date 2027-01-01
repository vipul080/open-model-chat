// Every colour comes from a few numbers that a theme sets in index.css: --h (accent hue), --h2 (second hue),
// --c (how strong the accent is), --nh and --nc (tint of the greys). --g5 is the grey for quiet text, lighter on dark. So a new theme is one line of CSS.
const scale = (steps, hue, strength) => Object.fromEntries(Object.entries(steps).map(([k, [l, c]]) => [k, `oklch(${l} calc(${c} * var(${strength})) var(${hue}) / <alpha-value>)`]));
const ACCENT = { 50: [0.97, 0.018], 100: [0.935, 0.036], 200: [0.88, 0.07], 300: [0.81, 0.115], 400: [0.73, 0.15], 500: [0.63, 0.18], 600: [0.52, 0.17], 700: [0.45, 0.15], 800: [0.39, 0.12], 900: [0.33, 0.09], 950: [0.245, 0.06] };
const GREY = { 50: [0.985, 0.003], 100: [0.966, 0.005], 200: [0.922, 0.008], 300: [0.868, 0.011], 400: [0.71, 0.018], 500: ["var(--g5)", 0.021], 600: [0.445, 0.022], 700: [0.365, 0.023], 800: [0.268, 0.021], 900: [0.2, 0.019], 950: [0.145, 0.017] };

export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  darkMode: "selector",
  theme: {
    extend: {
      colors: { accent: scale(ACCENT, "--h", "--c"), glow: scale(ACCENT, "--h2", "--c"), zinc: scale(GREY, "--nh", "--nc") },
      fontFamily: {
        display: ["Chakra Petch", "ui-sans-serif", "system-ui", "sans-serif"],
        sans: ["Inter", "ui-sans-serif", "system-ui", "-apple-system", "sans-serif"], mono: ["JetBrains Mono", "ui-monospace", "Menlo", "monospace"],
      },
    },
  },
  plugins: [],
};
