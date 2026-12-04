/*
    IoTwx.cpp

    This is the core implementation of the IoTwx
    class which implements communication and
    basic functionality for the node including
    configuration settings and indiciator lights
    or messages on the physical device.

    Copyright (c) 2020 keith maull
    Website    :
    Author     : kmaull
    Create Time:
    Change Log :
*/

#include "IoTwx.h"
#include "nvs_flash.h"
#include "nvs.h"
#include "BluetoothSerial.h" // Serial Bluetooth; see tutorial on: www.circuitdigest.com
#include "SPIFFS.h"
#include "time.h"
#include <WiFi.h>
#include <WiFiUdp.h>
#include <MQTT.h>           /// https://github.com/256dpi/arduino-mqtt
#include <ArduinoJson.h>
#include <SPI.h>
#include <M5_Ethernet.h>
#include <NTPClient.h>
#include "mqtt_client.h"     // ESP-IDF's MQTT client (part of the ESP32 Arduino core): MQTT over websockets and TLS
#include "esp_crt_bundle.h"  // the certificate authorities the core ships, to check the broker's certificate

MQTTClient       mqttClient;
WiFiUDP          ntpUDP;
EthernetUDP      ntpEthernetUDP;
WiFiClient       networkClient;
EthernetClient   networkClientPOE;
BluetoothSerial  btSerialConnection;
NTPClient        ethTimeClient(ntpEthernetUDP, "pool.ntp.org");

// unsigned long    t;
typedef uint32_t nvs_handle_t;
unsigned long    retry_count    = 0;
CRGB             leds[NUM_LEDS] = {LED_BLACK}; // Define the array of leds
bool             use_led        = false;


// -- MQTT over websockets -------------------------------------------------------------------------------------------
// A second way to reach the broker, used when "iotwx_mq_ws" is "1" (see IoTwx::connectMQTTWebsocket). The old path
// (arduino-mqtt over a plain TCP socket) is untouched and still the default.
static esp_mqtt_client_handle_t wsClient = nullptr;
static volatile bool            wsConnected = false;
static volatile bool            wsRefused   = false;  // the broker said no: wrong user name or password
static char                     wsUri[160];

/** A name no other board has: ESP32 boards that share a client name knock each other off the broker. */
static const char* deviceClientId() {
    static char id[32];
    if (id[0] == 0) snprintf(id, sizeof(id), "esp32-%012llx", (unsigned long long)ESP.getEfuseMac());
    return id;
}

static void ws_event_handler(void* arg, esp_event_base_t base, int32_t event_id, void* event_data) {
    esp_mqtt_event_t* ev = (esp_mqtt_event_t*)event_data;
    switch ((esp_mqtt_event_id_t)event_id) {
        case MQTT_EVENT_CONNECTED:
            wsConnected = true;
            wsRefused = false;
            break;
        case MQTT_EVENT_DISCONNECTED:
            wsConnected = false;
            break;
        case MQTT_EVENT_ERROR:
            if (ev && ev->error_handle && ev->error_handle->error_type == MQTT_ERROR_TYPE_CONNECTION_REFUSED) wsRefused = true;
            break;
        default:
            break;
    }
}

void init_led(){
    // set all the LEDs to black
    FastLED.clear();
    FastLED.show();

    FastLED.addLeds<NEOPIXEL, NEO_PIN>(leds, NUM_LEDS);  // GRB ordering is assumed
    use_led = true;
}


void blink_led(CRGB color, int speed){
    if (use_led) {
        leds[0] = color;

        for (int i = 0; i < speed ; i++)
        {
            FastLED.setBrightness(1);
            leds[0] = color;
            FastLED.show();
            delay(125);

            // Now turn the LED off, then pause
            leds[0] = LED_BLACK;
            FastLED.show();
            delay(250);
        }
    }
}


/**
 *
 * This function waits for delay_in_sec seconds for a
 * BT serial connection. If there is a connection, it will
 * accept the input as a valid JSON file and use that
 * file for the configuration of the device.
 *
 * See === for the details of what needs to go into
 * the config file.
 *
 * The code returns true if there is proper configuration
 * file uploaded and successfully stored in NVS memory,
 * otherwise false
 *
 */
bool wait_for_bluetooth_config(const char* uuid, long last_millis, int delay_in_sec)
{
    File                      file;
    StaticJsonDocument<1024>  doc;
    char                      jsonConfig[1024]  = {0};
    bool                      btConfig = false;
    bool                      localConfig = false;

    btSerialConnection.begin(uuid);
    SPIFFS.begin(true);

    Serial.println("[] Bluetooth Device is Ready to Pair");
    Serial.println("[] BT initialization: 90s");
    blink_led(LED_BT, LED_FAST);

    while (millis() - last_millis < delay_in_sec*1000) {
        if (btSerialConnection.available()) //Check if we receive anything from Bluetooth
        {
            for(int i=0; btSerialConnection.available(); i++) {
                jsonConfig[i] = char(btSerialConnection.read());
                Serial.print(jsonConfig[i]);
            }
            Serial.println("[] file uploaded from BT");
            delay(750);

            // store JSON file for future retrieval
            Serial.println("[] trying to store file to SPIFFS");
            file = SPIFFS.open("/config.json", FILE_WRITE);

            if(!file) {
                Serial.println("[] BT config file error");
                // return false;
            }
            else {
                Serial.println("[] file open for writing");

                if (file.print(jsonConfig)) {
                    // save the file
                    file.close();
                    Serial.println("[] SUCCESS JSON config file stored to SPIFFS");
                    Serial.println(jsonConfig);

                    // reopen the file from SPIFFS, store essential data to NVS
                    file = SPIFFS.open("/config.json", FILE_READ);
                    deserializeJson(doc, file);
                    file.close();

                    String output;
                    serializeJson(doc, output);
                    Serial.println("[] reading serialized json");

                    if (output == "null") {
                        Serial.println("[] config.json was empty: HALTING");
                        // return false;
                    } else {
                        Serial.println("[] BT config storing to NVS");
                        store_data_to_nvs("iotwx_mq_port",   (const char *)doc["iotwx_mq_port"]);
                        store_data_to_nvs("iotwx_mq_ip",     (const char *)doc["iotwx_mq_ip"]);
                        store_data_to_nvs("iotwx_wifi_ssid", (const char *)doc["iotwx_wifi_ssid"]);
                        store_data_to_nvs("iotwx_wifi_pwd",  (const char *)doc["iotwx_wifi_pwd"]);
                        store_data_to_nvs("iotwx_id",        (const char *)doc["iotwx_id"]);
                        Serial.println("[] BT config stored to NVS");
                        btConfig = true;
                    }
                }
            }
        }
        delay(20);
    }

    if (!btConfig) {
        file = SPIFFS.open("/config.json", FILE_READ);
        if (file) {
            deserializeJson(doc, file);
            file.close();

            String output;
            serializeJson(doc, output);
            Serial.println("[] reading serialized json");
            Serial.println(output);

            if (output == "null") {
                Serial.println("[] config.json was empty: HALTING");
                localConfig = false;
            } else if (doc.containsKey("iotwx_local_config")) {
                Serial.println("[] LOCAL config storing to NVS");
                store_data_to_nvs("iotwx_mq_port",   (const char *)doc["iotwx_mq_port"]);
                store_data_to_nvs("iotwx_mq_ip",     (const char *)doc["iotwx_mq_ip"]);
                store_data_to_nvs("iotwx_wifi_ssid", (const char *)doc["iotwx_wifi_ssid"]);
                store_data_to_nvs("iotwx_wifi_pwd",  (const char *)doc["iotwx_wifi_pwd"]);
                store_data_to_nvs("iotwx_id",        (const char *)doc["iotwx_id"]);
                Serial.println("[] LOCAL config stored to NVS");
                localConfig = true;
            }
        }
    }

    return localConfig || btConfig;
}

/**
 *
 * This function reads data from NVS memory given
 * the key as input.
 *
 * returns NULL if there is a problem, and an empty array
 * if the key was not found, otherwise it returns the value
 * of the key.
 *
 */
char* read_data_from_nvs(char* key) {
  Serial.print("\n");
  Serial.print("[info]: Opening Non-Volatile Storage (NVS) handle... \n");

  esp_err_t    err = nvs_flash_init();
  size_t       required_size;
  nvs_handle_t n_handle;

  // set up storage
  err = nvs_open("storage", NVS_READWRITE, &n_handle);

  if (err != ESP_OK) {
      Serial.print("[error]: Error opening NVS handle: "); Serial.print(esp_err_to_name(err));
      Serial.print("\n");

      return nullptr;
  } else {
      Serial.print("[info]: NVS open ... Done\n");
      Serial.print("[info]: Reading data from NVS ... \n");

      if (nvs_get_str(n_handle, key, NULL, &required_size) == ESP_OK) {
        char* val = (char *)malloc(required_size);

        switch (nvs_get_str(n_handle, key, val, &required_size)) {
            case ESP_OK:
                Serial.print("[info]: NVS read ... Done\n");
                // Never print a password to the serial port: anyone with a USB cable could read it.
                Serial.print("[info]: NVS {key:"); Serial.print(key); Serial.print(" = ");
                Serial.print(strstr(key, "pwd") ? "********" : val); Serial.print("}\n");
                break;
            case ESP_ERR_NVS_NOT_FOUND:
                Serial.print("[warn]: NVS The value is not initialized yet!\n");
                break;
            default :
                Serial.print("[error]: NVS Error reading: ");Serial.print(esp_err_to_name(err));
                Serial.println();
        }
        return val;
      }
  }
  // The key is not stored (or the storage could not be opened): say so, rather than returning whatever happens to be there.
  return nullptr;
}


/**
 * Like read_data_from_nvs, but for a setting that may legitimately be missing (older configurations do not have it):
 * returns fallback when the key is not stored. Never prints the value.
 */
static const char* read_optional_nvs(const char* key, const char* fallback) {
  nvs_handle_t n_handle;
  size_t       required_size = 0;
  nvs_flash_init();  // safe to repeat: it does nothing when the storage is already up
  if (nvs_open("storage", NVS_READONLY, &n_handle) != ESP_OK) return fallback;
  const char* result = fallback;
  if (nvs_get_str(n_handle, key, NULL, &required_size) == ESP_OK && required_size > 0) {
    char* val = (char*)malloc(required_size);
    if (val && nvs_get_str(n_handle, key, val, &required_size) == ESP_OK) result = val;
    else free(val);
  }
  nvs_close(n_handle);
  return result;
}


/**
 *
 * This function stores data into the NVS memory
 * of the ESP32.  It takes a key and value
 * as input and returns true if successful,
 * otherwise false.
 *
 */
bool store_data_to_nvs(char* key, const char* v) {
  esp_err_t    err = nvs_flash_init();
  nvs_handle_t n_handle;

  if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
    // TODO: bad things have just happened -- halt!
    // NVS partition was truncated and needs to be erased
    //      // Retry nvs_flash_init
    //      ESP_ERROR_CHECK(nvs_flash_erase());
    //      err = nvs_flash_init();
    return false;
  } else {
    ESP_ERROR_CHECK( err );

    Serial.print("\n");
    Serial.print("[info]: Opening Non-Volatile Storage (NVS) handle... ");

    err = nvs_open("storage", NVS_READWRITE, &n_handle);

    if (err != ESP_OK) {
        Serial.print("[error]: Error opening NVS handle:"); Serial.print(esp_err_to_name(err));
        return false;
    } else {
        Serial.print("[info]: NVS Done\n");

        err = nvs_set_str(n_handle, key, v);
        Serial.print((err != ESP_OK) ? "Failed!\n" : "Done\n");

        // After setting any values, nvs_commit() must be called!
        Serial.println("[info]: Committing updates in NVS ... ");
        err = nvs_commit(n_handle);
        Serial.print((err != ESP_OK) ? "Failed!\n" : "Done\n");

        // Close
        nvs_close(n_handle);

        return true;
    }
  }
}


IoTwx::IoTwx() {/* empty constructor */}


IoTwx::IoTwx(bool bt_config_status) {
    Serial.println("[] reading from NVS");
    Serial.println("[] setting IoTwx data");

    wifi_ssid   = (const char*)read_data_from_nvs("iotwx_wifi_ssid");
    wifi_passwd = (const char*)read_data_from_nvs("iotwx_wifi_pwd");
    mqtt_server = (const char*)read_data_from_nvs("iotwx_mq_ip");
    mqtt_port   = atoi((const char*)read_data_from_nvs("iotwx_mq_port"));
    device_id   = (const char*)read_data_from_nvs("iotwx_id");
    // Optional: a login for the broker, and MQTT over websockets (iotwx_mq_ws = "1", iotwx_mq_tls = "0" to turn TLS off).
    mqtt_user   = read_optional_nvs("iotwx_mq_user", "");
    mqtt_pwd    = read_optional_nvs("iotwx_mq_pwd", "");
    mqtt_path   = read_optional_nvs("iotwx_mq_path", "/mqtt");
    mqtt_ws     = strcmp(read_optional_nvs("iotwx_mq_ws", "0"), "1") == 0;
    mqtt_tls    = strcmp(read_optional_nvs("iotwx_mq_tls", "1"), "0") != 0;
    if (mqtt_ws && !wifi_conn) Serial.println("[warn]: MQTT over websockets needs Wi-Fi; using plain MQTT on Ethernet");
    // poe_mac     = (byte [])read_data_from_nvs("iotwx_poe_mac");

    configured = true;
}


IoTwx::IoTwx(const char* dev_id, const char* ssid,
             const char* pwd, const char* mqtt_ip,
             int mqtt_p, int tz) {
    wifi_ssid = ssid;
    wifi_passwd = pwd;
    mqtt_server = mqtt_ip;
    mqtt_port = mqtt_p;    device_id   = (const char*)read_data_from_nvs("iotwx_id");

    device_id = dev_id;
    timezone = tz;
}

/**
 *
 * This function publishes a measurement to the given
 * IoTwx object.
 *
 * @topic  the MQTT topic (e.g. "measurements/iotwx")
 * @sensor the sensor (e.g. "grove/i2c/bme680/pressure
 * @measurements are assumed to be floats
 * @offset is the amount of time in seconds to be subtracted
 * from the time the measurement is published to the time
 * it was measured, use an offset of 0 if the timestamp
 * of the measurement is intended to be time time it is
 * published.
 *
 */
void IoTwx::publishMQTTMeasurement(const char* topic, const char* sensor, float m, long offset) {
    char data[192] = {0};
    time_t t;
    struct tm timeinfo;  

  
    if (!wifi_conn)
    {
        // Switch to Ethernet UDP for NTP if WiFi lost
        ethTimeClient.update();
        Serial.println(ethTimeClient.getFormattedTime());
        t = ethTimeClient.getEpochTime();
        Serial.println(t);
    } else {
        retry_count = 0;
        while(!getLocalTime(&timeinfo) && retry_count < 10){
            Serial.println("[warn]:  Failed to obtain time");
            retry_count++;
        } 
        // time could possible not be set -- set it to internal runtime
        time(&t);
    }

    Serial.print("\n[info]: publishing mqtt payload = \n");

    snprintf(data, sizeof(data),
            "device: %s\nsensor: %s\nm: %f\nt: %lu\n",
            device_id, sensor, m, t); 

    Serial.println(data);

    if (useWebsocket()) {
        // QoS 1: the broker confirms it has the reading (a wrong topic or login shows up as no confirmation)
        if (wsClient == nullptr || esp_mqtt_client_publish(wsClient, topic, data, 0, 1, 0) < 0) {
            Serial.println("[warn]: websocket publish failed");
        }
    } else {
        mqttClient.publish(topic, data);
    }
    delay(750);
}

void IoTwx::disconnectMQTT() {
  if (useWebsocket()) {
    if (wsClient != nullptr) {
      // let the readings still waiting for the broker's confirmation go through (at most five seconds)
      for (int i = 0; i < 50 && esp_mqtt_client_get_outbox_size(wsClient) > 0; i++) delay(100);
      esp_mqtt_client_stop(wsClient);
      wsConnected = false;
    }
    return;
  }
  mqttClient.disconnect();
}

/**
 * Connect to the broker over websockets (wss://host:port/path with TLS, or ws:// when iotwx_mq_tls is "0").
 * The broker's certificate is checked against the authorities built into the ESP32 core, which only works when the clock
 * is right, so this waits for the network time first. A wrong user name or password restarts the board after a few tries
 * (same as the plain path does when the broker cannot be reached).
 */
void IoTwx::connectMQTTWebsocket() {
  // Certificates are only valid at certain times: wait (up to 30 s) for the network time.
  retry_count = 0;
  while (time(nullptr) < 1700000000 && retry_count < 60) {
    delay(500);
    retry_count++;
  }
  if (time(nullptr) < 1700000000) Serial.println("[warn]: network time not set; the broker's certificate may be refused");

  if (wsClient == nullptr) {
    snprintf(wsUri, sizeof(wsUri), "%s://%s:%d%s", mqtt_tls ? "wss" : "ws", mqtt_server, mqtt_port, mqtt_path);
    esp_mqtt_client_config_t cfg = {};
    cfg.broker.address.uri = wsUri;
    if (mqtt_tls) cfg.broker.verification.crt_bundle_attach = esp_crt_bundle_attach;
    cfg.credentials.username = (mqtt_user && mqtt_user[0]) ? mqtt_user : nullptr;
    cfg.credentials.client_id = deviceClientId();
    cfg.credentials.authentication.password = (mqtt_pwd && mqtt_pwd[0]) ? mqtt_pwd : nullptr;
    cfg.session.keepalive = 30;        // short: the connection passes through a web proxy
    cfg.network.timeout_ms = 15000;
    cfg.buffer.size = 1024;
    wsClient = esp_mqtt_client_init(&cfg);
    esp_mqtt_client_register_event(wsClient, MQTT_EVENT_ANY, ws_event_handler, nullptr);
    Serial.print("[info]: MQTT over websockets to "); Serial.println(wsUri);
  }

  wsConnected = false;
  wsRefused = false;
  esp_mqtt_client_start(wsClient);

  retry_count = 0;
  Serial.print("\n[info]: MQTT connecting (websocket)");
  while (!wsConnected) {
    Serial.print(".");
    blink_led(LED_MQTT, LED_MED);
    delay(2000);
    retry_count++;
    if (wsRefused) Serial.print(" (the broker refused the login)");
    if (retry_count > 10) {
      blink_led(LED_FAIL, LED_MED); blink_led(LED_WARN, LED_MED); blink_led(LED_OK, LED_MED);
      delay(30000);
      esp_restart();
    }
  }
  Serial.println();
  blink_led(LED_OK, LED_SLOW);
}

void IoTwx::establishCommunications() {
  IPAddress local_ip;
  bool timeSetFlag = false;
  
  if (wifi_conn) { // WLAN
    // connect to WiFi
    retry_count = 0;
    WiFi.begin(wifi_ssid, wifi_passwd);
    Serial.print("[info]: connecting to Wi-Fi SSID: ");
    Serial.println(wifi_ssid);
    // Never print the Wi-Fi password.

    while (WiFi.status() != WL_CONNECTED) {
        Serial.print(".");
        blink_led(LED_WIFI, LED_MED);
        delay(7500);

        retry_count++;

        if (retry_count > 10) {
            blink_led(LED_FAIL, LED_MED); blink_led(LED_WARN, LED_MED); blink_led(LED_OK, LED_MED);
            delay(10000);
            esp_restart();
        }
    }
    Serial.println("\n[info]: wifi connection SUCCESS");

    if (!useWebsocket()) mqttClient.begin(mqtt_server, mqtt_port, networkClient);

    // configure time client for network time on mesurement submit
    configTime(timezone, 0, "pool.ntp.org");    
    timeSetFlag = true;
  }
  else { // LAN/POE
    Serial.print("[info]: checking LAN ... ("); Serial.print(getPoEMACStr()); Serial.println(")");


    delay(2500);

    // byte mac[] = {0xDE, 0xAD, 0xBE, 0xEF, 0xFE, 0xED};
    SPI.begin(SCK, MISO, MOSI, -1);
    Ethernet.init(CS);
    Ethernet.begin(getPoEMAC());

    retry_count = 0;
    do {
        delay(2500);
        local_ip = Ethernet.localIP();
        retry_count++;
    } while(local_ip == IPAddress(0,0,0,0) && retry_count < 5);

    // if (local_ip == IPAddress(0,0,0,0)) {
    //     Serial.println("[warn]: LAN/POE IP address: "); 
    //     Serial.println(local_ip);
    //     Serial.println("[warn]: connection sequence FAIL ");
    //     Serial.println("[warn]: NTP time not set\n[info]: returning out of INCOMPLETE connection sequence ");
    //     blink_led(LED_FAIL, LED_MED);
    //     delay(2000);

    //     return;
    // } else {

    Serial.print("[info]: LAN/POE IP address: ");
    Serial.println(local_ip);

    mqttClient.begin(mqtt_server, mqtt_port, networkClientPOE);

    ethTimeClient.begin();
    ethTimeClient.forceUpdate();
    timeSetFlag = ethTimeClient.isTimeSet();

    Serial.println("\n[info]: connection sequence COMPLETED");
    
  }

  Serial.print("\n[info]: NTP time is set (");  Serial.print(timeSetFlag); Serial.println(")");

  // connect to MQTT, over websockets when configured to
  if (useWebsocket()) {
    connectMQTTWebsocket();
    return;
  }
  retry_count = 0;
  Serial.print("\n[info]: MQTT connecting (");
  Serial.print(mqtt_server); Serial.print(":"); Serial.print(mqtt_port); Serial.print(")");

  while (!mqttClient.connect(deviceClientId(), mqtt_user, mqtt_pwd)) {
    Serial.print(".");
    blink_led(LED_MQTT, LED_MED);
    delay(5000);

    retry_count++;
    if (retry_count > 10) {
      blink_led(LED_FAIL, LED_MED); blink_led(LED_WARN, LED_MED); blink_led(LED_OK, LED_MED);
      delay(30000);
      esp_restart();
    }
  }

  Serial.println();
  blink_led(LED_OK, LED_SLOW);
}
