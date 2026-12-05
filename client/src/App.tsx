import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Route, Router as WouterRouter, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";
import NotFound from "./pages/NotFound";

// Vite serves the GitHub Pages build under /pipeline/, other builds under /.
const routerBase = import.meta.env.BASE_URL.replace(/\/$/, "");

// Home renders every pipeline page itself (see pageRoute in lib/navigation.ts),
// so each known path maps to it and anything else falls through to NotFound.
const pagePaths = [
  "/",
  "/search",
  "/watch/:id",
  "/channel/:id",
  "/playlist/:id",
  "/history",
  "/library",
  "/playlists",
  "/subscriptions",
];

function Router() {
  return (
    <WouterRouter base={routerBase}>
      <Switch>
        {pagePaths.map(path => (
          <Route key={path} path={path} component={Home} />
        ))}
        <Route component={NotFound} />
      </Switch>
    </WouterRouter>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light">
        <TooltipProvider>
          <Toaster />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
