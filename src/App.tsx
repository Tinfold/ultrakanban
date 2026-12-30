import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Redirect, Route, Switch } from 'wouter'
import { ThemeProvider } from '@/components/app/ThemeProvider'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useLiveUpdates } from '@/hooks/use-live-updates'
import { BoardPage } from '@/pages/BoardPage'
import { HomePage } from '@/pages/HomePage'
import { OverviewPage } from '@/pages/OverviewPage'
import { PlanPage } from '@/pages/PlanPage'
import { PullRequestPage } from '@/pages/PullRequestPage'
import { SettingsPage } from '@/pages/SettingsPage'

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: true } },
})

function Routes() {
  useLiveUpdates()
  return (
    <div className="flex h-dvh flex-col overflow-x-hidden">
      <Switch>
        <Route path="/" component={HomePage} />
        <Route path="/overview/:tab?">{({ tab }) => <OverviewPage tab={tab} />}</Route>
        <Route path="/settings/:section?">{({ section }) => <SettingsPage section={section} />}</Route>
        {/* The Setup page's old address: docs, emails and `scripts/setup.sh` output link to it. */}
        <Route path="/setup">
          <Redirect to="/settings/setup" replace />
        </Route>
        <Route path="/b/:boardId/pr/:number/:tab?">
          {({ boardId, number, tab }) => (
            <PullRequestPage key={`${boardId}/${number}`} boardId={boardId} number={Number(number)} tab={tab} />
          )}
        </Route>
        <Route path="/b/:boardId/plans/:planId/:tab?">
          {({ boardId, planId, tab }) => <PlanPage key={planId} boardId={boardId} planId={planId} tab={tab} />}
        </Route>
        <Route path="/b/:boardId">{({ boardId }) => <BoardPage key={boardId} boardId={boardId} />}</Route>
        <Route>
          <HomePage />
        </Route>
      </Switch>
    </div>
  )
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider delayDuration={400}>
          <Routes />
          <Toaster position="bottom-right" />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
}
