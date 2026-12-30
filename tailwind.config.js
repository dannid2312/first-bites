module.exports = {
  content: ["./public/*.html", "./public/*.js"],
  theme: {
    extend: {
      colors: {
        page: "#FFD9E8",
        // dark is for hover states, light is for badges and soft buttons.
        brand: { DEFAULT: "#F06A8C", dark: "#DC4E73", light: "#FDE8EE" },
      },
    },
  },
};
