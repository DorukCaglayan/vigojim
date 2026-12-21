import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { toLocalDate } from '../../domain/dates';
import { DayScreen } from '../../features/day/DayScreen';

export default function TodayTab() {
  const [today, setToday] = useState(() => toLocalDate(new Date()));
  // The app can stay open past midnight: re-read the date whenever the tab is shown.
  useFocusEffect(useCallback(() => setToday(toLocalDate(new Date())), []));
  return <DayScreen date={today} isToday />;
}
