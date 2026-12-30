import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "dist/**",
    ".wrangler/**",
    // 배포를 위해 그대로 포함한 MediaPipe 벤더 런타임입니다.
    "public/mediapipe/**",
    // 같은 이유로 포함한 ONNX Runtime Web입니다.
    "public/ort/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
