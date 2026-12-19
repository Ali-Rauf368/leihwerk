import type { Config } from "tailwindcss";
const v = (n: string) => `rgb(var(--${n}) / <alpha-value>)`;
export default { content: ["./src/**/*.{ts,tsx}"], theme: { extend: { colors: { page: v("page"), card: v("card"), ink: v("ink"), soft: v("soft"), line: v("line"), brand: v("brand"), good: v("good"), bad: v("bad") }, fontFamily: { display: ["'Arial Narrow'", "'Roboto Condensed'", "'Liberation Sans Narrow'", "sans-serif"] } } } } satisfies Config;
