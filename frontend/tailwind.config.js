/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        bg: "var(--bg)",
        panel: "var(--panel)",
        subtle: "var(--sub)",
        border: {
          DEFAULT: "var(--bd)",
          strong: "var(--bd2)",
        },
        fg: {
          DEFAULT: "var(--fg)",
          muted: "var(--fg2)",
          subtle: "var(--fg3)",
        },
        accent: {
          DEFAULT: "var(--acc)",
          hover: "var(--accH)",
          text: "var(--accT)",
          soft: "var(--accS)",
        },
        success: {
          DEFAULT: "var(--okT)",
          soft: "var(--okS)",
          border: "var(--okB)",
        },
        failed: {
          DEFAULT: "var(--erT)",
          solid: "var(--erSolid)",
          soft: "var(--erS)",
          border: "var(--erB)",
        },
        healed: {
          DEFAULT: "var(--heT)",
          soft: "var(--heS)",
          border: "var(--heB)",
        },
        paused: {
          DEFAULT: "var(--paT)",
          solid: "var(--paSolid)",
          soft: "var(--paS)",
          border: "var(--paB)",
        },
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "monospace"],
      },
      fontSize: {
        xs: ["12px", "16px"],
        sm: ["13px", "18px"],
        base: ["14px", "20px"],
        lg: ["16px", "24px"],
        xl: ["20px", "28px"],
        "2xl": ["24px", "32px"],
      },
      borderRadius: {
        sm: "4px",
        DEFAULT: "6px",
        md: "8px",
        lg: "12px",
      },
      boxShadow: {
        toast: "0 1px 4px rgba(0, 0, 0, 0.08)",
      },
    },
  },
  plugins: [],
};
