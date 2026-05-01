import typescript from "@rollup/plugin-typescript";
import resolve from "@rollup/plugin-node-resolve";
import commonjs from "@rollup/plugin-commonjs";
import dts from "rollup-plugin-dts";

const tsPlugin = () => typescript({ tsconfig: "./tsconfig.build.json", declaration: false });

/** @type {import('rollup').RollupOptions[]} */
export default [
  // Core JS (lru-cache is an optional peer dep — leave it external)
  {
    input: "src/index.ts",
    external: ["lru-cache"],
    output: [
      { file: "dist/index.cjs", format: "cjs", sourcemap: true },
      { file: "dist/index.mjs", format: "es", sourcemap: true },
    ],
    plugins: [resolve(), commonjs(), tsPlugin()],
  },
  // Core DTS
  {
    input: "src/index.ts",
    output: { file: "dist/index.d.ts", format: "es" },
    plugins: [dts()],
  },
  // SQLite JS (better-sqlite3 has no runtime import — type-only, erased at emit)
  {
    input: "src/sqlite/index.ts",
    output: [
      { file: "dist/sqlite/index.cjs", format: "cjs", sourcemap: true },
      { file: "dist/sqlite/index.mjs", format: "es", sourcemap: true },
    ],
    plugins: [resolve(), commonjs(), tsPlugin()],
  },
  // SQLite DTS (externalize so .d.ts references better-sqlite3 types correctly)
  {
    input: "src/sqlite/index.ts",
    output: { file: "dist/sqlite/index.d.ts", format: "es" },
    external: ["better-sqlite3"],
    plugins: [dts()],
  },
];
