import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "@fontsource/barlow-condensed/400.css"
import "@fontsource/barlow-condensed/500.css"
import "@fontsource/barlow-condensed/600.css"
import "@fontsource/barlow-condensed/700.css"
import "@fontsource/barlow-condensed/800.css"
import "@fontsource/barlow-condensed/800-italic.css"
import "@fontsource/barlow-condensed/900.css"
import "@fontsource/barlow-condensed/900-italic.css"
import "./index.css"
import App from "./App"

document.addEventListener(
  "keydown",
  (e) => {
    if (e.key === "Escape") e.preventDefault()
  },
  true,
)

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
