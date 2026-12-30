import React from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { MaterialCommunityIcons } from "@expo/vector-icons";

export default function DeviceInfoHeader({ title, refresh, refreshing }) {
  return (
    <View style={styles.header}>
      <Text style={styles.title}>{title}</Text>
      <TouchableOpacity
        style={styles.button}
        onPress={refresh}
        disabled={refreshing}
        accessibilityRole="button"
        accessibilityLabel="Refresh device information"
        accessibilityState={{ busy: refreshing, disabled: refreshing }}
      >
        {refreshing ? (
          <ActivityIndicator size="small" color="#8ecbff" />
        ) : (
          <MaterialCommunityIcons
            name="refresh"
            size={24}
            color="#8ecbff"
            style={{ transform: [{ translateY: 2 }] }}
          />
        )}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 10,
  },
  title: {
    flexShrink: 1,
    color: "#ffffff",
    fontSize: 24,
    fontWeight: "800",
    textAlign: "center",
    marginLeft: 40,
  },
  button: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 1,
    // marginTop: 5,
  },
});
