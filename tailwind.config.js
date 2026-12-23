/** @type {import('tailwindcss').Config} */

// blue e indigo passam por variáveis CSS (definidas em src/index.css) para o
// tema sazonal poder trocar a cor principal do sistema inteiro sem mexer nas
// páginas. Os valores padrão das variáveis são os originais do Tailwind.
const escala = (nome) =>
  Object.fromEntries(
    ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'].map((t) => [
      t,
      `rgb(var(--c-${nome}-${t}) / <alpha-value>)`,
    ]),
  );

export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        blue: escala('blue'),
        indigo: escala('indigo'),
      },
    },
  },
  plugins: [],
}
