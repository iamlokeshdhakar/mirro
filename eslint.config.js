import hooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/",
      "**/.next/",
      "**/dist/",
      "**/next-env.d.ts",
      "packages/database/src/generated/",
      "tests/test-results/",
      "apps/web/public/",
    ],
  },
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      parserOptions: { projectService: { allowDefaultProject: ["*.js", "*.ts"] } },
    },
    rules: {
      // The mistakes that hurt most in a server: forgotten promises.
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": [
        "error",
        { checksVoidReturn: { attributes: false } },
      ],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },
  { ...hooks.configs.flat.recommended, files: ["apps/web/**/*.{ts,tsx}"] },
  // Tests read JSON answers whose shape is what they check.
  { files: ["tests/**", "**/*.test.ts"], rules: { "@typescript-eslint/no-explicit-any": "off" } },
);
