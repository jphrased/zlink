import * as Location from 'expo-location';
import { DeviceMotion } from 'expo-sensors';

/**
 * Phone sensors. G-force is worked out so it does NOT depend on how the phone is
 * mounted: longitudinal G comes from the change in car speed, lateral G from
 * speed x yaw rate (gyro rotation around the gravity axis). The left/right sign
 * may need flipping on some phones; there's a setting for it.
 */
export class PhoneSensors {
  lat: number | null = null;
  lon: number | null = null;
  gpsSpeed: number | null = null; // km/h
  yawRate = 0; // rad/s, around vertical
  private grav = { x: 0, y: 0, z: 9.81 };
  private locSub: Location.LocationSubscription | null = null;
  private motionSub: { remove(): void } | null = null;

  async start() {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status === 'granted') {
      this.locSub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 500, distanceInterval: 0 },
        (p) => {
          this.lat = p.coords.latitude;
          this.lon = p.coords.longitude;
          this.gpsSpeed = p.coords.speed != null && p.coords.speed >= 0 ? p.coords.speed * 3.6 : null;
        },
      );
    }
    if (await DeviceMotion.isAvailableAsync()) {
      DeviceMotion.setUpdateInterval(50);
      this.motionSub = DeviceMotion.addListener((m) => {
        const ag = m.accelerationIncludingGravity, a = m.acceleration;
        if (ag && a) {
          const k = 0.05; // low-pass gravity estimate
          this.grav.x += (ag.x - a.x - this.grav.x) * k;
          this.grav.y += (ag.y - a.y - this.grav.y) * k;
          this.grav.z += (ag.z - a.z - this.grav.z) * k;
        }
        const r = m.rotationRate;
        if (r) {
          const n = Math.hypot(this.grav.x, this.grav.y, this.grav.z) || 1;
          const deg = (r.beta * this.grav.x + r.gamma * this.grav.y + r.alpha * this.grav.z) / n;
          const yaw = (deg * Math.PI) / 180;
          this.yawRate += (yaw - this.yawRate) * 0.3;
        }
      });
    }
  }

  stop() {
    this.locSub?.remove();
    this.motionSub?.remove();
    this.locSub = null;
    this.motionSub = null;
  }
}
