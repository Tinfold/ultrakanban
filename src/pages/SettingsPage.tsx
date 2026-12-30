import { useEffect } from 'react'
import { useLocation } from 'wouter'
import { AppHeader } from '@/components/app/AppHeader'
import { SideTabs } from '@/components/common/SideTabs'
import { SETTINGS_SECTIONS } from '@/components/settings/sections'
import { useSetup } from '@/hooks/queries'
import { missingLogin } from '@/lib/setup'
import { sideTabIds } from '@/lib/side-tabs'

const ID_PREFIX = 'settings'

export function SettingsPage({ section }: { section?: string }) {
  const { id: active, label } = SETTINGS_SECTIONS.find(({ id }) => id === section) ?? SETTINGS_SECTIONS[0]
  const [, navigate] = useLocation()
  const { data: setup } = useSetup()

  useEffect(() => {
    document.title = `${label} · Settings · ultrakanban`
  }, [label])

  return (
    <>
      <AppHeader />
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-4xl grid-cols-1 gap-5 p-4 sm:p-6">
          <h1 className="text-lg font-semibold tracking-tight">Settings</h1>
          <div className="flex flex-col gap-5 sm:flex-row sm:gap-6">
            <SideTabs
              tabs={SETTINGS_SECTIONS}
              active={active}
              onSelect={(id) => navigate(`/settings/${id}`)}
              idPrefix={ID_PREFIX}
              label="Settings sections"
              badges={{
                setup: missingLogin(setup) && (
                  <span role="img" aria-label="Not finished" className="size-2 shrink-0 rounded-full bg-primary" />
                ),
              }}
              className="-mx-4 px-4 sm:sticky sm:top-6 sm:mx-0 sm:self-start sm:border-r-0 sm:p-0"
            />
            {/* Every section has its panel, so each tab's aria-controls points at one; only the active one is rendered. */}
            {SETTINGS_SECTIONS.map(({ id, component: Section }) => (
              <div
                key={id}
                id={sideTabIds(ID_PREFIX, id).panel}
                role="tabpanel"
                aria-labelledby={sideTabIds(ID_PREFIX, id).tab}
                hidden={id !== active}
                className="min-w-0 max-w-2xl flex-1"
              >
                {id === active && <Section />}
              </div>
            ))}
          </div>
        </div>
      </main>
    </>
  )
}
