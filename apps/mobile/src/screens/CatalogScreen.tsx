import { useFocusEffect } from "@react-navigation/native";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useState } from "react";
import {
  Alert,
  FlatList,
  Image,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { api, type ProductDto, uploadProductPhoto } from "../api/client";
import { KeyboardScreen } from "../components/KeyboardScreen";
import { formatTiyin, uzsInputToTiyin } from "../money";

interface VariantDraft {
  sku: string;
  size: string;
  color: string;
  priceUzs: string;
  qty: string;
}

const emptyVariant = (): VariantDraft => ({ sku: "", size: "", color: "", priceUzs: "", qty: "" });

export function CatalogScreen({ onOpenProduct }: { onOpenProduct?: (p: ProductDto) => void }) {
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [variants, setVariants] = useState<VariantDraft[]>([emptyVariant()]);
  const [saving, setSaving] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setProducts(await api<ProductDto[]>("/products"));
    } catch {
      // offline — keep last list
    }
  }, []);

  // refresh whenever the tab (re)gains focus — e.g. returning from the edit screen
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  async function save() {
    const payloadVariants = [];
    for (const v of variants) {
      const price = uzsInputToTiyin(v.priceUzs);
      if (!v.sku.trim() || !price) {
        Alert.alert("Xato", "Har bir variant uchun SKU va narx (UZS) kiriting");
        return;
      }
      const attrs: Record<string, string> = {};
      if (v.size.trim()) attrs.size = v.size.trim();
      if (v.color.trim()) attrs.color = v.color.trim();
      payloadVariants.push({
        sku: v.sku.trim(),
        attrs,
        price,
        initialQuantity: Number(v.qty) || 0,
      });
    }
    if (!title.trim()) {
      Alert.alert("Xato", "Mahsulot nomini kiriting");
      return;
    }
    setSaving(true);
    try {
      await api("/products", {
        method: "POST",
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim() || undefined,
          variants: payloadVariants,
        }),
      });
      setShowForm(false);
      setTitle("");
      setDescription("");
      setVariants([emptyVariant()]);
      await refresh();
    } catch (e) {
      Alert.alert("Xato", e instanceof Error ? e.message : "Saqlab bo'lmadi");
    } finally {
      setSaving(false);
    }
  }

  async function addPhoto(product: ProductDto) {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: "images",
      quality: 0.7,
    });
    const asset = result.assets?.[0];
    if (result.canceled || !asset) return;
    const ok = await uploadProductPhoto(product.id, asset.uri, asset.mimeType ?? undefined);
    if (!ok) {
      Alert.alert("Xato", "Rasm yuklanmadi");
      return;
    }
    await refresh();
  }

  return (
    <View style={styles.container}>
      <FlatList
        data={products}
        keyExtractor={(p) => p.id}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await refresh();
              setRefreshing(false);
            }}
          />
        }
        ListEmptyComponent={<Text style={styles.empty}>Katalog bo'sh — mahsulot qo'shing</Text>}
        renderItem={({ item }) => (
          <TouchableOpacity
            style={styles.card}
            activeOpacity={onOpenProduct ? 0.7 : 1}
            onPress={() => onOpenProduct?.(item)}
          >
            <View style={styles.cardHeader}>
              {item.photos[0] ? (
                <Image source={{ uri: item.photos[0] }} style={styles.photo} />
              ) : (
                <TouchableOpacity style={styles.photoPlaceholder} onPress={() => addPhoto(item)}>
                  <Text style={styles.photoPlaceholderText}>📷{"\n"}Rasm</Text>
                </TouchableOpacity>
              )}
              <View style={{ flex: 1, marginLeft: 10 }}>
                <Text style={styles.title}>{item.title}</Text>
                {item.description ? (
                  <Text style={styles.description} numberOfLines={2}>
                    {item.description}
                  </Text>
                ) : null}
              </View>
              {item.variants.some((v) => v.lowStock) && (
                <View style={styles.lowBadge}>
                  <Text style={styles.lowBadgeText}>Kam qoldi</Text>
                </View>
              )}
            </View>
            {item.variants.map((v) => (
              <View key={v.id} style={styles.variantRow}>
                <Text style={styles.sku}>
                  {v.sku}
                  {Object.values(v.attrs).length > 0 && ` · ${Object.values(v.attrs).join("/")}`}
                </Text>
                <Text style={styles.price}>{formatTiyin(v.price)}</Text>
                <Text style={[styles.stock, v.lowStock && styles.stockLow]}>
                  {v.quantityOnHand} dona
                  {v.quantityReserved > 0 && ` (+${v.quantityReserved} band)`}
                </Text>
              </View>
            ))}
          </TouchableOpacity>
        )}
      />
      <TouchableOpacity style={styles.fab} onPress={() => setShowForm(true)}>
        <Text style={styles.fabText}>＋</Text>
      </TouchableOpacity>

      <Modal
        visible={showForm}
        animationType="slide"
        onRequestClose={() => setShowForm(false)}
        statusBarTranslucent
        navigationBarTranslucent
      >
        <KeyboardScreen>
          <ScrollView
            style={styles.form}
            contentContainerStyle={{ paddingBottom: 60 }}
            keyboardShouldPersistTaps="handled"
          >
            <Text style={styles.formTitle}>Yangi mahsulot</Text>
            <TextInput
              style={styles.input}
              placeholder="Nomi (masalan: Ayollar sumkasi)"
              value={title}
              onChangeText={setTitle}
            />
            <TextInput
              style={styles.input}
              placeholder="Tavsif (ixtiyoriy)"
              value={description}
              onChangeText={setDescription}
            />
            {variants.map((v, idx) => (
              <View key={`variant-${idx.toString()}`} style={styles.variantForm}>
                <Text style={styles.variantFormTitle}>Variant {idx + 1}</Text>
                <TextInput
                  style={styles.input}
                  placeholder="SKU (masalan: BAG-RED)"
                  autoCapitalize="characters"
                  value={v.sku}
                  onChangeText={(t) => updateVariant(idx, { sku: t })}
                />
                <View style={styles.rowInputs}>
                  <TextInput
                    style={[styles.input, styles.inputHalf]}
                    placeholder="O'lcham"
                    value={v.size}
                    onChangeText={(t) => updateVariant(idx, { size: t })}
                  />
                  <TextInput
                    style={[styles.input, styles.inputHalf]}
                    placeholder="Rang"
                    value={v.color}
                    onChangeText={(t) => updateVariant(idx, { color: t })}
                  />
                </View>
                <View style={styles.rowInputs}>
                  <TextInput
                    style={[styles.input, styles.inputHalf]}
                    placeholder="Narx (UZS)"
                    keyboardType="numeric"
                    value={v.priceUzs}
                    onChangeText={(t) => updateVariant(idx, { priceUzs: t })}
                  />
                  <TextInput
                    style={[styles.input, styles.inputHalf]}
                    placeholder="Soni"
                    keyboardType="numeric"
                    value={v.qty}
                    onChangeText={(t) => updateVariant(idx, { qty: t })}
                  />
                </View>
              </View>
            ))}
            <TouchableOpacity onPress={() => setVariants((vs) => [...vs, emptyVariant()])}>
              <Text style={styles.addVariant}>+ Variant qo'shish</Text>
            </TouchableOpacity>
            <View style={styles.formButtons}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowForm(false)}>
                <Text style={styles.cancelText}>Bekor</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.saveBtn} onPress={save} disabled={saving}>
                <Text style={styles.saveText}>{saving ? "…" : "Saqlash"}</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </KeyboardScreen>
      </Modal>
    </View>
  );

  function updateVariant(idx: number, patch: Partial<VariantDraft>) {
    setVariants((vs) => vs.map((v, i) => (i === idx ? { ...v, ...patch } : v)));
  }
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f5f6f8" },
  empty: { textAlign: "center", color: "#999", marginTop: 48 },
  card: {
    backgroundColor: "#fff",
    borderRadius: 12,
    margin: 8,
    marginBottom: 0,
    padding: 12,
  },
  cardHeader: { flexDirection: "row", marginBottom: 8 },
  photo: { width: 56, height: 56, borderRadius: 8, backgroundColor: "#eee" },
  photoPlaceholder: {
    width: 56,
    height: 56,
    borderRadius: 8,
    backgroundColor: "#f0f2f5",
    alignItems: "center",
    justifyContent: "center",
  },
  photoPlaceholderText: { fontSize: 10, textAlign: "center", color: "#888" },
  title: { fontSize: 16, fontWeight: "600" },
  description: { fontSize: 13, color: "#777", marginTop: 2 },
  variantRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 5,
    borderTopWidth: 0.5,
    borderTopColor: "#f0f0f0",
  },
  sku: { fontSize: 13, color: "#444", flex: 1 },
  price: { fontSize: 13, fontWeight: "600", marginRight: 10 },
  stock: { fontSize: 13, color: "#2e7d32", minWidth: 78, textAlign: "right" },
  stockLow: { color: "#c62828", fontWeight: "700" },
  lowBadge: {
    alignSelf: "flex-start",
    backgroundColor: "#fdecea",
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginLeft: 6,
  },
  lowBadgeText: { color: "#c62828", fontSize: 11, fontWeight: "700" },
  fab: {
    position: "absolute",
    right: 20,
    bottom: 24,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: "#1a73e8",
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
  },
  fabText: { color: "#fff", fontSize: 26, lineHeight: 30 },
  form: { flex: 1, backgroundColor: "#fff", padding: 20, paddingTop: 56 },
  formTitle: { fontSize: 22, fontWeight: "700", marginBottom: 16 },
  input: {
    borderWidth: 1,
    borderColor: "#ddd",
    borderRadius: 10,
    padding: 12,
    fontSize: 15,
    marginBottom: 10,
  },
  rowInputs: { flexDirection: "row", gap: 10 },
  inputHalf: { flex: 1 },
  variantForm: {
    borderWidth: 1,
    borderColor: "#eee",
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
    backgroundColor: "#fafbfc",
  },
  variantFormTitle: { fontSize: 13, fontWeight: "600", color: "#888", marginBottom: 8 },
  addVariant: { color: "#1a73e8", fontWeight: "600", marginVertical: 8 },
  formButtons: { flexDirection: "row", gap: 12, marginTop: 12 },
  cancelBtn: {
    flex: 1,
    padding: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#ddd",
    alignItems: "center",
  },
  cancelText: { fontSize: 16, color: "#666" },
  saveBtn: {
    flex: 2,
    padding: 14,
    borderRadius: 10,
    backgroundColor: "#1a73e8",
    alignItems: "center",
  },
  saveText: { fontSize: 16, color: "#fff", fontWeight: "600" },
});
