import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { api, type ProductDto, uploadProductPhoto, type VariantDto } from "../api/client";
import { KeyboardScreen } from "../components/KeyboardScreen";
import { uzsInputToTiyin } from "../money";

interface VariantEditDraft {
  sku: string;
  size: string;
  color: string;
  priceUzs: string;
  threshold: string;
}

interface NewVariantDraft {
  sku: string;
  size: string;
  color: string;
  priceUzs: string;
  qty: string;
}

/** tiyin string → UZS input string (catalog prices have no fraction) */
function tiyinToUzsInput(tiyin: string): string {
  return tiyin.length > 2 ? tiyin.slice(0, -2) : "0";
}

function draftFromVariant(v: VariantDto): VariantEditDraft {
  return {
    sku: v.sku,
    size: v.attrs.size ?? "",
    color: v.attrs.color ?? "",
    priceUzs: tiyinToUzsInput(v.price),
    threshold: String(v.lowStockThreshold),
  };
}

function apiErrorText(e: unknown): string {
  const msg = e instanceof Error ? e.message : "";
  if (msg.includes("sku_already_exists")) return "Bu SKU allaqachon mavjud";
  if (msg.includes("has_reserved_stock"))
    return "Band qilingan zaxira bor — avval buyurtmalarni yakunlang";
  if (msg.includes("last_active_variant"))
    return "Oxirgi variantni arxivlab bo'lmaydi — mahsulotni arxivlang";
  return "Saqlab bo'lmadi";
}

export function ProductEditScreen({
  product: initial,
  onDone,
}: {
  product: ProductDto;
  onDone: () => void;
}) {
  const [product, setProduct] = useState<ProductDto>(initial);
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description ?? "");
  const [drafts, setDrafts] = useState<Record<string, VariantEditDraft>>({});
  const [newVariant, setNewVariant] = useState<NewVariantDraft | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setDrafts(Object.fromEntries(initial.variants.map((v) => [v.id, draftFromVariant(v)])));
  }, [initial]);

  const reload = useCallback(async (): Promise<ProductDto | null> => {
    const list = await api<ProductDto[]>("/products");
    const fresh = list.find((p) => p.id === initial.id) ?? null;
    if (fresh) {
      setProduct(fresh);
      setDrafts(Object.fromEntries(fresh.variants.map((v) => [v.id, draftFromVariant(v)])));
    }
    return fresh;
  }, [initial.id]);

  async function saveProduct() {
    if (!title.trim()) {
      Alert.alert("Xato", "Mahsulot nomini kiriting");
      return;
    }
    setBusy(true);
    try {
      await api(`/products/${product.id}`, {
        method: "PATCH",
        body: JSON.stringify({ title: title.trim(), description: description.trim() || null }),
      });
      await reload();
      Alert.alert("Saqlandi", "Mahsulot yangilandi");
    } catch (e) {
      Alert.alert("Xato", apiErrorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveVariant(v: VariantDto) {
    const d = drafts[v.id];
    if (!d) return;
    const price = uzsInputToTiyin(d.priceUzs);
    const threshold = /^\d+$/.test(d.threshold.trim()) ? Number(d.threshold.trim()) : null;
    if (!d.sku.trim() || !price || threshold === null) {
      Alert.alert("Xato", "SKU, narx (UZS) va kam qoldiq chegarasini to'g'ri kiriting");
      return;
    }
    const attrs: Record<string, string> = {};
    if (d.size.trim()) attrs.size = d.size.trim();
    if (d.color.trim()) attrs.color = d.color.trim();
    setBusy(true);
    try {
      await api(`/variants/${v.id}`, {
        method: "PATCH",
        body: JSON.stringify({ sku: d.sku.trim(), attrs, price, lowStockThreshold: threshold }),
      });
      await reload();
      Alert.alert("Saqlandi", "Variant yangilandi");
    } catch (e) {
      Alert.alert("Xato", apiErrorText(e));
    } finally {
      setBusy(false);
    }
  }

  function archiveVariant(v: VariantDto) {
    Alert.alert("Tasdiqlash", `${v.sku} varianti arxivlanadi. Davom etasizmi?`, [
      { text: "Yo'q", style: "cancel" },
      {
        text: "Ha",
        style: "destructive",
        onPress: () => {
          void (async () => {
            try {
              await api(`/variants/${v.id}`, { method: "DELETE" });
              await reload();
            } catch (e) {
              Alert.alert("Xato", apiErrorText(e));
            }
          })();
        },
      },
    ]);
  }

  async function addVariant() {
    if (!newVariant) return;
    const price = uzsInputToTiyin(newVariant.priceUzs);
    if (!newVariant.sku.trim() || !price) {
      Alert.alert("Xato", "Har bir variant uchun SKU va narx (UZS) kiriting");
      return;
    }
    const attrs: Record<string, string> = {};
    if (newVariant.size.trim()) attrs.size = newVariant.size.trim();
    if (newVariant.color.trim()) attrs.color = newVariant.color.trim();
    setBusy(true);
    try {
      await api(`/products/${product.id}/variants`, {
        method: "POST",
        body: JSON.stringify({
          sku: newVariant.sku.trim(),
          attrs,
          price,
          initialQuantity: Number(newVariant.qty) || 0,
        }),
      });
      setNewVariant(null);
      await reload();
    } catch (e) {
      Alert.alert("Xato", apiErrorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function addPhoto() {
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
    await reload();
  }

  function removePhoto(index: number) {
    Alert.alert("Tasdiqlash", "Rasm o'chiriladi. Davom etasizmi?", [
      { text: "Yo'q", style: "cancel" },
      {
        text: "Ha",
        style: "destructive",
        onPress: () => {
          void (async () => {
            try {
              await api(`/products/${product.id}/photos/${index}`, { method: "DELETE" });
              await reload();
            } catch (e) {
              Alert.alert("Xato", apiErrorText(e));
            }
          })();
        },
      },
    ]);
  }

  function archiveProduct() {
    Alert.alert(
      "Mahsulotni arxivlash",
      "Mahsulot va barcha variantlari katalogdan olib tashlanadi. Buyurtmalar tarixi saqlanadi.",
      [
        { text: "Bekor", style: "cancel" },
        {
          text: "Arxivlash",
          style: "destructive",
          onPress: () => {
            void (async () => {
              try {
                await api(`/products/${product.id}`, { method: "DELETE" });
                onDone();
              } catch (e) {
                Alert.alert("Xato", apiErrorText(e));
              }
            })();
          },
        },
      ],
    );
  }

  return (
    <KeyboardScreen>
      <ScrollView
        style={styles.container}
        contentContainerStyle={{ paddingBottom: 60 }}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.sectionTitle}>Mahsulot</Text>
        <TextInput style={styles.input} placeholder="Nomi" value={title} onChangeText={setTitle} />
        <TextInput
          style={styles.input}
          placeholder="Tavsif (ixtiyoriy)"
          value={description}
          onChangeText={setDescription}
        />
        <TouchableOpacity style={styles.saveBtn} onPress={saveProduct} disabled={busy}>
          <Text style={styles.saveText}>{busy ? "…" : "Saqlash"}</Text>
        </TouchableOpacity>

        <Text style={styles.sectionTitle}>Rasmlar</Text>
        <View style={styles.photoRow}>
          {product.photos.map((url, idx) => (
            <View key={url} style={styles.photoWrap}>
              <Image source={{ uri: url }} style={styles.photo} />
              <TouchableOpacity style={styles.photoRemove} onPress={() => removePhoto(idx)}>
                <Text style={styles.photoRemoveText}>✕</Text>
              </TouchableOpacity>
            </View>
          ))}
          <TouchableOpacity style={styles.photoAdd} onPress={addPhoto}>
            <Text style={styles.photoAddText}>＋{"\n"}Rasm</Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.sectionTitle}>Variantlar</Text>
        {product.variants.map((v) => {
          const d = drafts[v.id];
          if (!d) return null;
          return (
            <View key={v.id} style={styles.variantForm}>
              <View style={styles.variantHeader}>
                <Text style={styles.variantFormTitle}>{v.sku}</Text>
                <Text style={[styles.stock, v.lowStock && styles.stockLow]}>
                  {v.quantityOnHand} dona
                  {v.quantityReserved > 0 && ` (+${v.quantityReserved} band)`}
                </Text>
              </View>
              <TextInput
                style={styles.input}
                placeholder="SKU"
                autoCapitalize="characters"
                value={d.sku}
                onChangeText={(t) => updateDraft(v.id, { sku: t })}
              />
              <View style={styles.rowInputs}>
                <TextInput
                  style={[styles.input, styles.inputHalf]}
                  placeholder="O'lcham"
                  value={d.size}
                  onChangeText={(t) => updateDraft(v.id, { size: t })}
                />
                <TextInput
                  style={[styles.input, styles.inputHalf]}
                  placeholder="Rang"
                  value={d.color}
                  onChangeText={(t) => updateDraft(v.id, { color: t })}
                />
              </View>
              <View style={styles.rowInputs}>
                <TextInput
                  style={[styles.input, styles.inputHalf]}
                  placeholder="Narx (UZS)"
                  keyboardType="numeric"
                  value={d.priceUzs}
                  onChangeText={(t) => updateDraft(v.id, { priceUzs: t })}
                />
                <TextInput
                  style={[styles.input, styles.inputHalf]}
                  placeholder="Kam qoldiq (0 — o'chirilgan)"
                  keyboardType="numeric"
                  value={d.threshold}
                  onChangeText={(t) => updateDraft(v.id, { threshold: t })}
                />
              </View>
              <Text style={styles.hint}>Kam qoldiq chegarasi: 0 — o'chirilgan</Text>
              <View style={styles.variantButtons}>
                <TouchableOpacity onPress={() => archiveVariant(v)}>
                  <Text style={styles.archiveVariant}>Arxivlash</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.saveVariantBtn}
                  onPress={() => saveVariant(v)}
                  disabled={busy}
                >
                  <Text style={styles.saveText}>{busy ? "…" : "Saqlash"}</Text>
                </TouchableOpacity>
              </View>
            </View>
          );
        })}

        {newVariant ? (
          <View style={styles.variantForm}>
            <Text style={styles.variantFormTitle}>Yangi variant</Text>
            <TextInput
              style={styles.input}
              placeholder="SKU (masalan: BAG-RED)"
              autoCapitalize="characters"
              value={newVariant.sku}
              onChangeText={(t) => setNewVariant((d) => d && { ...d, sku: t })}
            />
            <View style={styles.rowInputs}>
              <TextInput
                style={[styles.input, styles.inputHalf]}
                placeholder="O'lcham"
                value={newVariant.size}
                onChangeText={(t) => setNewVariant((d) => d && { ...d, size: t })}
              />
              <TextInput
                style={[styles.input, styles.inputHalf]}
                placeholder="Rang"
                value={newVariant.color}
                onChangeText={(t) => setNewVariant((d) => d && { ...d, color: t })}
              />
            </View>
            <View style={styles.rowInputs}>
              <TextInput
                style={[styles.input, styles.inputHalf]}
                placeholder="Narx (UZS)"
                keyboardType="numeric"
                value={newVariant.priceUzs}
                onChangeText={(t) => setNewVariant((d) => d && { ...d, priceUzs: t })}
              />
              <TextInput
                style={[styles.input, styles.inputHalf]}
                placeholder="Soni"
                keyboardType="numeric"
                value={newVariant.qty}
                onChangeText={(t) => setNewVariant((d) => d && { ...d, qty: t })}
              />
            </View>
            <View style={styles.variantButtons}>
              <TouchableOpacity onPress={() => setNewVariant(null)}>
                <Text style={styles.cancelText}>Bekor</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.saveVariantBtn} onPress={addVariant} disabled={busy}>
                <Text style={styles.saveText}>{busy ? "…" : "Qo'shish"}</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <TouchableOpacity
            onPress={() => setNewVariant({ sku: "", size: "", color: "", priceUzs: "", qty: "" })}
          >
            <Text style={styles.addVariant}>+ Variant qo'shish</Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity style={styles.archiveBtn} onPress={archiveProduct}>
          <Text style={styles.archiveText}>Mahsulotni arxivlash</Text>
        </TouchableOpacity>
      </ScrollView>
    </KeyboardScreen>
  );

  function updateDraft(id: string, patch: Partial<VariantEditDraft>) {
    setDrafts((ds) => {
      const current = ds[id];
      return current ? { ...ds, [id]: { ...current, ...patch } } : ds;
    });
  }
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff", padding: 20 },
  sectionTitle: { fontSize: 15, fontWeight: "700", color: "#555", marginTop: 18, marginBottom: 8 },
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
  hint: { fontSize: 12, color: "#999", marginBottom: 8 },
  saveBtn: {
    padding: 14,
    borderRadius: 10,
    backgroundColor: "#1a73e8",
    alignItems: "center",
  },
  saveVariantBtn: {
    paddingVertical: 10,
    paddingHorizontal: 24,
    borderRadius: 10,
    backgroundColor: "#1a73e8",
    alignItems: "center",
  },
  saveText: { fontSize: 15, color: "#fff", fontWeight: "600" },
  cancelText: { fontSize: 15, color: "#666" },
  photoRow: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  photoWrap: { position: "relative" },
  photo: { width: 72, height: 72, borderRadius: 8, backgroundColor: "#eee" },
  photoRemove: {
    position: "absolute",
    top: -6,
    right: -6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "#c62828",
    alignItems: "center",
    justifyContent: "center",
  },
  photoRemoveText: { color: "#fff", fontSize: 12, fontWeight: "700" },
  photoAdd: {
    width: 72,
    height: 72,
    borderRadius: 8,
    backgroundColor: "#f0f2f5",
    alignItems: "center",
    justifyContent: "center",
  },
  photoAddText: { fontSize: 12, textAlign: "center", color: "#888" },
  variantForm: {
    borderWidth: 1,
    borderColor: "#eee",
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
    backgroundColor: "#fafbfc",
  },
  variantHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  variantFormTitle: { fontSize: 13, fontWeight: "600", color: "#888" },
  variantButtons: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 4,
  },
  stock: { fontSize: 13, color: "#2e7d32" },
  stockLow: { color: "#c62828", fontWeight: "700" },
  addVariant: { color: "#1a73e8", fontWeight: "600", marginVertical: 8 },
  archiveVariant: { color: "#c62828", fontWeight: "600" },
  archiveBtn: {
    marginTop: 28,
    padding: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#c62828",
    alignItems: "center",
  },
  archiveText: { color: "#c62828", fontSize: 16, fontWeight: "600" },
});
