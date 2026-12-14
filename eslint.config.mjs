import tseslint from "typescript-eslint";
export default tseslint.config(
  ...tseslint.configs.recommended,
  { languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } }, rules: { "@typescript-eslint/no-explicit-any": "warn", "no-unused-vars": "off", "@typescript-eslint/no-unused-vars": "error" } }
);
