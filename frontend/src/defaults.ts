import type {
  SegmentForm,
  SplitForm,
  RestStopForm,
  IntermediateRestStopForm,
} from "./types";
import { makeDefaultDayHours } from "./types";
import { browserTimezone } from "./components/TimezoneSelect";

export const DEFAULT_REST_STOP: RestStopForm = {
  enabled: false,
  name: "",
  address: "",
  alt: "",
  sameHoursEveryDay: true,
  allDays: makeDefaultDayHours(),
  perDay: [
    makeDefaultDayHours(),
    makeDefaultDayHours(),
    makeDefaultDayHours(),
    makeDefaultDayHours(),
    makeDefaultDayHours(),
    makeDefaultDayHours(),
    makeDefaultDayHours(),
  ],
};

export function cloneRestStop(): RestStopForm {
  return {
    ...DEFAULT_REST_STOP,
    allDays: { ...DEFAULT_REST_STOP.allDays },
    perDay: DEFAULT_REST_STOP.perDay.map((d) => ({
      ...d,
    })) as RestStopForm["perDay"],
  };
}

export const DEFAULT_INTERMEDIATE_REST_STOP: IntermediateRestStopForm = {
  enabled: false,
  distance: "",
  name: "",
  address: "",
  alt: "",
  sameHoursEveryDay: true,
  allDays: makeDefaultDayHours(),
  perDay: [
    makeDefaultDayHours(),
    makeDefaultDayHours(),
    makeDefaultDayHours(),
    makeDefaultDayHours(),
    makeDefaultDayHours(),
    makeDefaultDayHours(),
    makeDefaultDayHours(),
  ],
};

export function cloneIntermediateRestStop(): IntermediateRestStopForm {
  return {
    ...DEFAULT_INTERMEDIATE_REST_STOP,
    allDays: { ...DEFAULT_INTERMEDIATE_REST_STOP.allDays },
    perDay: DEFAULT_INTERMEDIATE_REST_STOP.perDay.map((d) => ({
      ...d,
    })) as IntermediateRestStopForm["perDay"],
  };
}

export const DEFAULT_SPLIT: SplitForm = {
  distance: "",
  sub_split_mode: "hour",
  sub_split_override: false,
  sub_split_count: "1",
  sub_split_distance: "",
  last_sub_split_threshold: "20",
  sub_split_distances: "",
  rest_stop: cloneRestStop(),
  intermediate_stop: cloneIntermediateRestStop(),
  down_time: "",
  moving_speed: "",
  adjustment_time: "",
  differentTimezone: false,
  timezone: browserTimezone,
  tzManuallySet: false,
  notes: "",
};

export function makeDefaultSplit(): SplitForm {
  return {
    ...DEFAULT_SPLIT,
    rest_stop: cloneRestStop(),
    intermediate_stop: cloneIntermediateRestStop(),
  };
}

export function makeDefaultSegment(): SegmentForm {
  return {
    name: "",
    sleep_time: "",
    include_end_down_time: false,
    down_time_ratio: "",
    split_delta: "",
    moving_speed: "",
    min_moving_speed: "",
    splitCount: "1",
    splits: [makeDefaultSplit()],
    nullified: false,
    fixed_elapsed_time: "",
  };
}
