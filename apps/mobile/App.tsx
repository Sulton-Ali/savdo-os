import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { type ConversationDto, loadSession } from "./src/api/client";
import { ChatThreadScreen } from "./src/screens/ChatThreadScreen";
import { ConversationListScreen } from "./src/screens/ConversationListScreen";
import { LoginScreen } from "./src/screens/LoginScreen";
import { connectRealtime, disconnectRealtime } from "./src/ws";

export type RootStackParamList = {
  Inbox: undefined;
  Chat: { conversationId: string; title: string };
};

const Stack = createNativeStackNavigator<RootStackParamList>();

export default function App() {
  const [ready, setReady] = useState(false);
  const [authed, setAuthed] = useState(false);

  useEffect(() => {
    void loadSession().then((hasSession) => {
      setAuthed(hasSession);
      setReady(true);
      if (hasSession) connectRealtime();
    });
    return disconnectRealtime;
  }, []);

  if (!ready) {
    return (
      <View style={{ flex: 1, justifyContent: "center" }}>
        <ActivityIndicator size="large" color="#1a73e8" />
      </View>
    );
  }

  if (!authed) {
    return (
      <>
        <StatusBar style="dark" />
        <LoginScreen
          onLoggedIn={() => {
            setAuthed(true);
            connectRealtime();
          }}
        />
      </>
    );
  }

  return (
    <NavigationContainer>
      <StatusBar style="dark" />
      <Stack.Navigator>
        <Stack.Screen name="Inbox" options={{ title: "SavdoOS — Xabarlar" }}>
          {({ navigation }) => (
            <ConversationListScreen
              onOpen={(c: ConversationDto) =>
                navigation.navigate("Chat", { conversationId: c.id, title: c.customerName })
              }
            />
          )}
        </Stack.Screen>
        <Stack.Screen name="Chat" options={({ route }) => ({ title: route.params.title })}>
          {({ route }) => <ChatThreadScreen conversationId={route.params.conversationId} />}
        </Stack.Screen>
      </Stack.Navigator>
    </NavigationContainer>
  );
}
