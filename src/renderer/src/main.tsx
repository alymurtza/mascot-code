import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { AddWindow } from './AddWindow'
import { PopWindow } from './PopWindow'
import { inAddWindow } from './store'
import './styles.css'
import './design.css'

const inPopWindow = location.hash === '#pop'
document.documentElement.classList.toggle('pop-page', inPopWindow)

createRoot(document.getElementById('root')!).render(
  <StrictMode>{inPopWindow ? <PopWindow /> : inAddWindow ? <AddWindow /> : <App />}</StrictMode>
)
