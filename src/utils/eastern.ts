import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";

dayjs.extend(utc);
dayjs.extend(timezone);

export const ET = "America/New_York";

// Plain dayjs whose wall-clock fields are Eastern time (EST/EDT handled automatically), so existing .format/.startOf/.subtract code keeps working
export const toET = (v?: any) => dayjs(dayjs(v).tz(ET).format("YYYY-MM-DDTHH:mm:ss"));
export const nowET = () => toET();
