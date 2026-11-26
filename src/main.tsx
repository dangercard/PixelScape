import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// The heading font, served with the site (not from Google Fonts: a page that keeps your photos to itself shouldn't
// tell anyone else who's visiting)
import '@fontsource/pixelify-sans/500.css'
import '@fontsource/pixelify-sans/600.css'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
