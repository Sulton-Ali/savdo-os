import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { StatusBar } from "expo-status-bar";
import { type ReactNode, useEffect, useState } from "react";
import { ActivityIndicator, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { type ConversationDto, loadSession, type ProductDto } from "./src/api/client";
import { CatalogScreen } from "./src/screens/CatalogScreen";
import { ChatThreadScreen } from "./src/screens/ChatThreadScreen";
import { ConversationListScreen } from "./src/screens/ConversationListScreen";
import { LoginScreen } from "./src/screens/LoginScreen";
import { NewOrderScreen } from "./src/screens/NewOrderScreen";
import { OrdersScreen } from "./src/screens/OrdersScreen";
import { ProductEditScreen } from "./src/screens/ProductEditScreen";
import { RegisterScreen } from "./src/screens/RegisterScreen";
import { SettingsScreen } from "./src/screens/SettingsScreen";
import { connectRealtime, disconnectRealtime } from "./src/ws";

export type InboxStackParamList = {
  Inbox: undefined;
  Chat: { conversationId: string; title: string };
  NewOrder: { conversationId: string };
};

export type CatalogStackParamList = {
  CatalogList: undefined;
  ProductEdit: { product: ProductDto };
};

const Stack = createNativeStackNavigator<InboxStackParamList>();
const CatalogNav = createNativeStackNavigator<CatalogStackParamList>();
const Tabs = createBottomTabNavigator();

function InboxStack() {
  return (
    <Stack.Navigator>
      <Stack.Screen name="Inbox" options={{ title: "Xabarlar" }}>
        {({ navigation }) => (
          <ConversationListScreen
            onOpen={(c: ConversationDto) =>
              navigation.navigate("Chat", { conversationId: c.id, title: c.customerName })
            }
          />
        )}
      </Stack.Screen>
      <Stack.Screen
        name="Chat"
        options={({ route, navigation }) => ({
          title: route.params.title,
          headerRight: () => (
            <TouchableOpacity
              onPress={() =>
                navigation.navigate("NewOrder", { conversationId: route.params.conversationId })
              }
            >
              <Text style={{ fontSize: 22 }}>🧾</Text>
            </TouchableOpacity>
          ),
        })}
      >
        {({ route }) => <ChatThreadScreen conversationId={route.params.conversationId} />}
      </Stack.Screen>
      <Stack.Screen name="NewOrder" options={{ title: "Yangi buyurtma" }}>
        {({ route, navigation }) => (
          <NewOrderScreen
            conversationId={route.params.conversationId}
            onDone={() => navigation.goBack()}
          />
        )}
      </Stack.Screen>
    </Stack.Navigator>
  );
}

function CatalogStack() {
  return (
    <CatalogNav.Navigator>
      <CatalogNav.Screen name="CatalogList" options={{ title: "Katalog" }}>
        {({ navigation }) => (
          <CatalogScreen
            onOpenProduct={(p: ProductDto) => navigation.navigate("ProductEdit", { product: p })}
          />
        )}
      </CatalogNav.Screen>
      <CatalogNav.Screen name="ProductEdit" options={{ title: "Mahsulotni tahrirlash" }}>
        {({ route, navigation }) => (
          <ProductEditScreen product={route.params.product} onDone={() => navigation.goBack()} />
        )}
      </CatalogNav.Screen>
    </CatalogNav.Navigator>
  );
}

function TabIcon({ glyph }: { glyph: string }) {
  return <Text style={{ fontSize: 18 }}>{glyph}</Text>;
}

function Providers({ children }: { children: ReactNode }) {
  return <SafeAreaProvider>{children}</SafeAreaProvider>;
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [authed, setAuthed] = useState(false);
  const [showRegister, setShowRegister] = useState(false);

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
      <Providers>
        <View style={{ flex: 1, justifyContent: "center" }}>
          <ActivityIndicator size="large" color="#1a73e8" />
        </View>
      </Providers>
    );
  }

  if (!authed) {
    return (
      <Providers>
        <StatusBar style="dark" />
        {showRegister ? (
          <RegisterScreen
            onRegistered={() => {
              setShowRegister(false);
              setAuthed(true);
              connectRealtime();
            }}
            onBack={() => setShowRegister(false)}
          />
        ) : (
          <LoginScreen
            onLoggedIn={() => {
              setAuthed(true);
              connectRealtime();
            }}
            onRegister={() => setShowRegister(true)}
          />
        )}
      </Providers>
    );
  }

  return (
    <Providers>
      <NavigationContainer>
        <StatusBar style="dark" />
        <Tabs.Navigator screenOptions={{ tabBarActiveTintColor: "#1a73e8" }}>
          <Tabs.Screen
            name="InboxTab"
            component={InboxStack}
            options={{
              headerShown: false,
              title: "Xabarlar",
              tabBarIcon: () => <TabIcon glyph="💬" />,
            }}
          />
          <Tabs.Screen
            name="CatalogTab"
            component={CatalogStack}
            options={{
              headerShown: false,
              title: "Katalog",
              tabBarIcon: () => <TabIcon glyph="📦" />,
            }}
          />
          <Tabs.Screen
            name="OrdersTab"
            component={OrdersScreen}
            options={{ title: "Buyurtmalar", tabBarIcon: () => <TabIcon glyph="🧾" /> }}
          />
          <Tabs.Screen
            name="SettingsTab"
            options={{ title: "Sozlamalar", tabBarIcon: () => <TabIcon glyph="⚙️" /> }}
          >
            {() => (
              <SettingsScreen
                onLogout={() => {
                  disconnectRealtime();
                  setAuthed(false);
                }}
              />
            )}
          </Tabs.Screen>
        </Tabs.Navigator>
      </NavigationContainer>
    </Providers>
  );
}
