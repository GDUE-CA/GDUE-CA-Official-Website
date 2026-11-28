import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // 本站大量图片来自用户上传/外部占位图，尺寸与优化策略由业务决定；
      // 统一按规则配置为关闭，避免在每个组件里写行内 eslint-disable。
      "@next/next/no-img-element": "off",
      // React 19 的这条规则是渲染性能建议，不是正确性错误。本站多处在 effect 中
      // 同步水合 localStorage / 主题 / 时区，再触发一次渲染是 SSR 安全所必需的；
      // 统一降为 warning，保留可见性，避免 80+ 行内禁用污染代码。
      "react-hooks/set-state-in-effect": "warn",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // pdf.js 的 worker 是上游发布的压缩产物，不参与本项目源码规范。
    "public/pdf/pdf.worker.min.mjs",
  ]),
]);

export default eslintConfig;
