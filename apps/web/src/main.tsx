import { buildThemeStylesheet } from "@receipts/tokens";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import "./fonts.css";
import "./styles.css";

const styleEl = document.createElement("style");
styleEl.id = "receipts-theme-tokens";
styleEl.textContent = buildThemeStylesheet();
document.head.appendChild(styleEl);

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Root element #root not found");
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
