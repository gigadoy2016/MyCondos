import { SafeAreaView, StyleSheet, Text, View } from "react-native";

export default function App() {
  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.card}>
        <Text style={styles.title}>MyCondos Mobile</Text>
        <Text style={styles.subtitle}>
          Lead Alerts · Quick Repost · Condo Portfolio (Phase 1 Starter)
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f8fafc", justifyContent: "center", padding: 20 },
  card: { backgroundColor: "#ffffff", padding: 24, borderRadius: 16, borderWidth: 1, borderColor: "#e2e8f0" },
  title: { fontSize: 22, fontWeight: "700", color: "#0f172a" },
  subtitle: { fontSize: 14, color: "#475569", marginTop: 8, lineHeight: 20 },
});
