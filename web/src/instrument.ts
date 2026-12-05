// Start Sentry before any other module of the app runs. main.tsx imports this file first.
import { installSentry } from "./lib/sentry";

installSentry();
