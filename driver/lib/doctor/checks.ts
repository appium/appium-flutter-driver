import type {IDoctorCheck} from '@appium/types';
import {doctor as androidDoctor} from 'appium-android-driver';
import {doctor as iosDoctor} from 'appium-xcuitest-driver';

// The checks of a platform are left out when its SKIP_* variable is set

// shared
export const homeEnvVarCheck: IDoctorCheck = iosDoctor.required.homeEnvVarCheck;
export const optionalFfmpegCheck = androidDoctor.optionalFfmpegCheck;

export let androidHomeCheck: typeof androidDoctor.androidHomeCheck | undefined;
export let javaHomeCheck: typeof androidDoctor.javaHomeCheck | undefined;
export let javaHomeValueCheck: typeof androidDoctor.javaHomeValueCheck | undefined;
export let androidSdkCheck: typeof androidDoctor.androidSdkCheck | undefined;
export let optionalBundletoolCheck: typeof androidDoctor.optionalBundletoolCheck | undefined;
export let optionalGstreamerCheck: typeof androidDoctor.optionalGstreamerCheck | undefined;
if (!process.env.SKIP_ANDROID) {
  androidHomeCheck = androidDoctor.androidHomeCheck;
  javaHomeCheck = androidDoctor.javaHomeCheck;
  javaHomeValueCheck = androidDoctor.javaHomeValueCheck;
  androidSdkCheck = androidDoctor.androidSdkCheck;
  optionalBundletoolCheck = androidDoctor.optionalBundletoolCheck;
  optionalGstreamerCheck = androidDoctor.optionalGstreamerCheck;
}

export let xcodeCheck: typeof iosDoctor.required.xcodeCheck | undefined;
export let xcodeToolsCheck: typeof iosDoctor.required.xcodeToolsCheck | undefined;
export let envVarAndPathCheck: IDoctorCheck | undefined;
export let optionalApplesimutilsCommandCheck: typeof iosDoctor.optional.optionalApplesimutilsCheck | undefined;
if (!process.env.SKIP_IOS) {
  xcodeCheck = iosDoctor.required.xcodeCheck;
  xcodeToolsCheck = iosDoctor.required.xcodeToolsCheck;
  envVarAndPathCheck = iosDoctor.required.homeEnvVarCheck;
  optionalApplesimutilsCommandCheck = iosDoctor.optional.optionalApplesimutilsCheck;
}
