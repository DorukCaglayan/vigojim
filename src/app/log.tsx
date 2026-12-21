import { useLocalSearchParams } from 'expo-router';

import { LogSheet } from '../features/log/LogSheet';

export default function LogRoute() {
  const { sessionId, exerciseId } = useLocalSearchParams<{ sessionId: string; exerciseId: string }>();
  return <LogSheet key={`${sessionId}:${exerciseId}`} sessionId={Number(sessionId)} exerciseId={Number(exerciseId)} />;
}
