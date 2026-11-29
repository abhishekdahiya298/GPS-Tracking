"use client";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

/**
 * Keeps one broken part of a page from blanking the whole app ("Application error"): shows what
 * went wrong, with a retry, and leaves the menu and the rest of the page working.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; label: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error(`[${this.props.label}]`, error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="grid justify-items-center gap-3 rounded-2xl border border-border bg-card p-8 text-center shadow-card">
        <span className="grid size-12 place-items-center rounded-xl bg-warning-soft text-warning">
          <AlertTriangle className="size-6" aria-hidden="true" />
        </span>
        <p className="m-0 text-base font-semibold">{this.props.label} couldn&apos;t show this</p>
        <p className="m-0 max-w-md text-sm text-muted-foreground">Try again, or pick another range. If it keeps happening, send RIO GPS this message: <code className="text-xs">{this.state.error.message}</code></p>
        <Button variant="secondary" onClick={() => this.setState({ error: null })}>
          <RotateCcw /> Try again
        </Button>
      </div>
    );
  }
}
