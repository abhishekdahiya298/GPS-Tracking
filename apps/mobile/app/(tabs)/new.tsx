import { Redirect } from "expo-router";

/** The broker's "New load" tab is a button (see the tabs layout); landing here opens the form. */
export default function NewLoadTab() {
  return <Redirect href="/load/new" />;
}
