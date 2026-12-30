
import React, { useRef, useState } from "react";

import { View, Text, StyleSheet, StatusBar, Platform } from "react-native";
import Navbar from "./src/components/Navbar/Navbar";



import { SafeAreaView } from "react-native-safe-area-context";
import { I18nManager } from 'react-native'; // import I18nManager to manage layout direction
 I18nManager.allowRTL(false);  // disable right-to-left layout
 I18nManager.forceRTL(false); // disable right-to-left layout

 import Welcome from "./src/components/Welcome/Welcome";
 import Login1 from "./src/components/Login1/Login1";
 import Tabs from "./src/components/Tabs/Tabs";
 import Footer from "./src/components/Footer/Footer";
 import AnimatedSplash from "./src/components/AnimatedSplash/AnimatedSplash";
 import SourceTabs from "./src/components/SourceTabs/SourceTabs";

export default function App() {
  const [isConnected, setIsConnected] = useState(false); // welcome -> login. sent to Navbar
  const [isLoggedIn, setIsLoggedIn] = useState(false); // login -> tabs.
  const [connectedDevice, setConnectedDevice] = useState(null);
  const [showAnimatedSplash, setShowAnimatedSplash] = useState(true); // Show animated splash on app start
  
  const [deviceType, setDeviceType] = useState(null); // Stores whether the selected BLE device is a detector or source.

  // Welcome and Navbar are siblings, so App forwards the card's request to Navbar.
  // The ref exposes only a connect action; BLE permissions, scanning, and the picker
  // remain owned by Navbar. React clears the handle if Navbar unmounts.
  const navbarRef = useRef(null);
  // Only the mounted, authenticated dashboard exposes a camera toggle.
  const cameraToggleRef = useRef(null);

  const handleWelcomeConnect = () => {
    // Welcome must never act as a disconnect button. Navbar also checks its current
    // device ref, covering taps received before App's connection state re-renders.
    if (isConnected || connectedDevice) return;
    return navbarRef.current?.startConnection();
  };


  // Show the custom animated intro first.
// After AnimatedSplash finishes, it calls onFinish and the normal app appears.
if (showAnimatedSplash) {
  return (
    <>
      <StatusBar
  translucent={false}
  backgroundColor="#061E38"
  barStyle="light-content"
/>
      <AnimatedSplash onFinish={() => setShowAnimatedSplash(false)} />
    </>
  );
}
  return (
    <SafeAreaView style={styles.container}>
      <StatusBar
        translucent={false} // keep false so background color shows on Android
        backgroundColor="#4b46ac" // visible blue background
        barStyle="light-content" // light icons/text on top of blue
      />
      <Navbar
        ref={navbarRef}
        dashboardDevice={isConnected && isLoggedIn ? connectedDevice : null}
        onCameraToggle={() => cameraToggleRef.current?.()}
        onBleConnected={(device, type) => {
        setConnectedDevice(device); // Store the connected BLE device
        setDeviceType(type); // Store the detected device type (detector or source)
        setIsConnected(true); // BLE connected, show login or tabs based on login state

        // Temporary verification before we add SourceTabs.
        if (__DEV__) console.log(" App js: Connected device type received by App.js:", type);
        }}
        onBleDisconnected={() => { 
              if (__DEV__) console.log(
                "App.js: Returning to Home screen:",
                new Date().toISOString(),
              );
          setConnectedDevice(null);  // Clear device
          setIsConnected(false);     // BLE disconnected
          setIsLoggedIn(false);      // Reset login state
          setDeviceType(null); // Clear device type on disconnect
        }}
      />
      
      {/* Render flow: Welcome → Login1 → Tabs */}
      {isConnected ? (
          isLoggedIn ? ( // If connected and logged in, show Tabs or SourceTabs based on device type
              deviceType === "source" ? (
                <SourceTabs device={connectedDevice} cameraToggleRef={cameraToggleRef} />
              ) : ( // Render Tabs if the connected device is a detector
                <Tabs device={connectedDevice} cameraToggleRef={cameraToggleRef} />
              )  
          ) : ( // If connected but not logged in, show Login1
            <Login1
              device={connectedDevice}          // Pass the BLE device to Login1
              onLogin={() => setIsLoggedIn(true)} // Login1 calls this after passkey
            /> 
            
          )
      ) : ( // If not connected, show Welcome
        <View style={{ flex: 1 }}>
  {/* Centered Welcome */}
  <View style={{ flex: 1, justifyContent: "center" }}>
    <Welcome onConnect={handleWelcomeConnect} />
  </View >

  {/* Footer at the very bottom */}
  <Footer />
</View>

      )}

      
      
      {/* Main content area
      <View style={styles.content}>
        <Text style={styles.title}>FGD BLE!</Text>
        <Text style={styles.subtitle}>MY Expo app is connected!! </Text>
      </View> */}
    </SafeAreaView>
  );
}


const styles = StyleSheet.create({
  container: {
    flex: 1,
    //backgroundColor: "#2d2d2dff",
    backgroundColor: "#061E38", // #082849e3 option
    elevation: 4,                // shadow for Android
    shadowColor: "#000",         // shadow for iOS
    shadowOpacity: 0.1,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 4,

    // Remove justifyContent and alignItems here 
    // because they center EVERYTHING in the middle
  },
  
  content: {
    flex: 1,
    justifyContent: "center",     // center only the text vertically
    alignItems: "center",         // center horizontally
    color: "#fff",
  },
  title: {
    fontSize: 26,
    fontWeight: "bold",
    color: "#fdfdfdff",
  },
  subtitle: {
    fontSize: 16,
    color: "#ffffffff",
    marginTop: 8,
  },
});

