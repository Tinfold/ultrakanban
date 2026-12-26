import { createRoot } from 'react-dom/client'
import { Demo } from './Demo'
import '../index.css'
import { createSession, readParams } from './session'

const params = readParams(location.search)

// No StrictMode: it mounts everything twice, and what a scene does must happen exactly once.
createRoot(document.getElementById('root')!).render(<Demo params={params} initialSession={createSession(params)} />)
