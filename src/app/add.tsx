import { useLocalSearchParams } from 'expo-router';

import { AddSheet } from '../features/add/AddSheet';

export default function AddRoute() {
  const { sessionId } = useLocalSearchParams<{ sessionId: string }>();
  return <AddSheet key={sessionId} sessionId={Number(sessionId)} />;
}
