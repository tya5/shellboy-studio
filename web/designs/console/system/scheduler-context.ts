import { createContext } from "preact";
import type { DesignScheduler } from "../../../ui-core/src/design";

import { browserScheduler } from "../../../ui-core/browser-scheduler";

export const SchedulerContext = createContext<DesignScheduler>(browserScheduler);
