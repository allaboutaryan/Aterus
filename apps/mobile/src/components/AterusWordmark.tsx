import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);

export function AterusWordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const aspectRatio = 94.3941 / 56.96;
  return (
    <Svg
      accessibilityLabel="Aterus"
      height={props.height}
      width={props.height * aspectRatio}
      viewBox="15.5309 37 94.3941 56.96"
    >
      <ThemedPath
        d="M19.39 93.96L43.53 37L54.68 37L78.83 93.96L64.59 93.96L59.63 80.96L38.58 80.96L33.63 93.96ZM42.92 69.19L55.3 69.19L49.11 52.48ZM106.07 56.81L106.07 76.62L98.64 76.62L98.64 64.24L86.25 64.24L86.25 56.81ZM79.92 77.71L85.17 82.96L104.98 63.15L99.73 57.9Z"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}
