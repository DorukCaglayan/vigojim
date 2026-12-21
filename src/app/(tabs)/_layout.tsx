import { Tabs } from 'expo-router/js-tabs';

import { Icon } from '../../ui/controls';
import { colors, typography } from '../../ui/theme';

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.onSurfaceVariant,
        tabBarStyle: { backgroundColor: colors.surfaceLow, borderTopColor: colors.outlineVariant },
        tabBarLabelStyle: typography.labelSm,
        sceneStyle: { backgroundColor: colors.background },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: 'Today', tabBarIcon: ({ color }) => <Icon name="today" color={color as string} /> }}
      />
      <Tabs.Screen
        name="calendar"
        options={{ title: 'Calendar', tabBarIcon: ({ color }) => <Icon name="calendar-month" color={color as string} /> }}
      />
      <Tabs.Screen
        name="exercises"
        options={{ title: 'Exercises', tabBarIcon: ({ color }) => <Icon name="fitness-center" color={color as string} /> }}
      />
    </Tabs>
  );
}
